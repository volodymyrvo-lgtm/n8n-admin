/**
 * Назва банера за описом джоби, що його створила. n8n передає figmaImageName
 * сирою (наприклад, «194_az»), а ми приводимо її до вигляду:
 *   - початкове число замінюється на число після «em id» (у push-джобах: після «push id»);
 *   - в кінець додається суфікс _c15|_c30 (churn), _v<N>, _r<N>; у push-джобах ще й _p.
 *
 *   «churn 30 em id 18 az v2 r10 id 194»,        «194_az» -> «18_az_c30_v2_r10»
 *   «churn 30 push id 10 az v1 r10 id 315 b2»,   «315_az» -> «10_az_c30_v1_r10_p»
 *
 * «b2» в кінці опису ігнорується. Якщо опис неповний чи неоднозначний, а назва
 * не починається з числа, назва лишається як прийшла (resolveBannerName повертає
 * причину в problem). Скрипт scripts/rename-banners.mjs тримає ті самі правила
 * для банерів, створених до появи цього модуля: міняючи одне, міняйте й друге.
 */

const EXTENSION = /\.(?:png|jpe?g|gif)$/i;
/** Суфікс, який міг уже бути в назві (повторне застосування не дублює його). */
const OLD_SUFFIX = /_c(?:15|30)_v\d+_r\d+(?:_p)?$/i;
const LONE_P = /_p$/i;
/** Слово push, зокрема в складених: web_push, mobile-push; «pushover» не рахується. */
const PUSH_WORD = /(?<![a-z])push(?![a-z])/i;
/** «b2» наприкінці опису (з роздільниками перед ним) не враховуємо. */
const TRAILING_B2 = /[\s_,;.-]*(?<![a-z0-9])b2\s*$/i;

const MAX_NAME_LENGTH = 255;

export function isPushJob(description: string | null | undefined, messageType: string | null | undefined): boolean {
  return PUSH_WORD.test(description ?? '') || PUSH_WORD.test(messageType ?? '');
}

/** Єдине значення групи в тексті; 0 збігів -> null, >1 різних -> 'ambiguous'. */
function single(text: string, regex: RegExp): string | null {
  const values = [...new Set([...text.matchAll(regex)].map((match) => match[1]!))];
  if (values.length === 0) return null;
  return values.length === 1 ? values[0]! : 'ambiguous';
}

type Parts = { idNumber: string; suffix: string } | { problem: string };

/** Число й суфікс з опису джоби. Для push-джоби число береться з «push id» (або «em id»). */
export function parseDescription(description: string | null | undefined, push: boolean): Parts {
  const text = description?.replace(TRAILING_B2, '');
  if (!text?.trim()) return { problem: 'порожній task_description' };

  const idLabel = push ? 'push id' : 'em id';
  const idRegex = push ? /(?<![a-z0-9])(?:push|em)[\s_-]*id[\s_-]*(\d+)(?![a-z0-9])/gi : /(?<![a-z0-9])em[\s_-]*id[\s_-]*(\d+)(?![a-z0-9])/gi;
  const found: Array<[string, string | null]> = [
    [idLabel, single(text, idRegex)],
    ['churn', single(text, /\bchurn[\s_-]*(15|30)\b/gi)],
    ['v', single(text, /(?<![a-z0-9])v[\s_-]*(\d+)(?![a-z0-9])/gi)],
    ['r', single(text, /(?<![a-z0-9])r[\s_-]*(\d+)(?![a-z0-9])/gi)],
  ];
  const missing = found.filter(([, value]) => value === null).map(([key]) => key);
  if (missing.length > 0) return { problem: `не знайдено: ${missing.join(', ')}` };
  const ambiguous = found.filter(([, value]) => value === 'ambiguous').map(([key]) => key);
  if (ambiguous.length > 0) return { problem: `неоднозначно: ${ambiguous.join(', ')}` };

  const [idNumber, churn, v, r] = found.map(([, value]) => value!) as [string, string, string, string];
  return { idNumber, suffix: `_c${churn}_v${v}_r${r}${push ? '_p' : ''}` };
}

/** Нова назва: початкове число -> idNumber, старий суфікс -> новий. null, якщо назва не починається з числа. */
export function applyParts(name: string, idNumber: string, suffix: string, push: boolean): string | null {
  const extension = name.match(EXTENSION)?.[0] ?? '';
  let base = name.slice(0, name.length - extension.length);
  const withoutSuffix = base.replace(OLD_SUFFIX, '');
  // Для push-джоби прибираємо й самотнє «_p».
  base = withoutSuffix !== base ? withoutSuffix : push ? base.replace(LONE_P, '') : base;
  if (!/^\d+/.test(base)) return null;
  return `${base.replace(/^\d+/, idNumber)}${suffix}${extension}`;
}

export interface ResolvedBannerName {
  name: string;
  /** Чому назву лишено як є (опис неповний тощо). Немає, якщо назву сформовано. */
  problem?: string;
}

/** Назва банера за джобою; на будь-яку проблему повертає назву з n8n без змін. */
export function resolveBannerName(
  figmaImageName: string,
  job: { taskDescription: string | null; messageType: string | null },
): ResolvedBannerName {
  const push = isPushJob(job.taskDescription, job.messageType);
  const parts = parseDescription(job.taskDescription, push);
  if ('problem' in parts) return { name: figmaImageName, problem: parts.problem };

  const name = applyParts(figmaImageName, parts.idNumber, parts.suffix, push);
  if (name === null) return { name: figmaImageName, problem: 'назва не починається з числа' };
  if (name.length > MAX_NAME_LENGTH) return { name: figmaImageName, problem: `нова назва довша за ${MAX_NAME_LENGTH} символів` };
  return { name };
}
