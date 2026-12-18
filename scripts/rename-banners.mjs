// Разове перейменування банерів за task_description джоби, що створила банер:
//  - початкове число назви замінюється на число після "em id";
//  - в кінець дописується суфікс: _c15|_c30 (churn), _v<N>, _r<N>.
//   Приклад джоби: "churn 30 em id 18 az v2 r10 id 194", банер "194_az"
//   -> "18_az_c30_v2_r10".
//
// Запуск (за замовчуванням dry-run, у БД нічого не пишеться):
//   node --env-file=.env scripts/rename-banners.mjs
//   node --env-file=.env scripts/rename-banners.mjs --apply
//
// Правила:
//  - чіпаємо лише банери, яких ще не відправляли (pending/approved/rejected/send_failed);
//    sending/sent пропускаємо: файл уже в Customer.io під старою назвою;
//  - банер без джоби, без task_description або з неоднозначним/неповним
//    описом пропускаємо й друкуємо в звіті, нічого не вгадуємо;
//  - назва мусить починатися з числа (воно й замінюється); інакше банер у звіті «не розібрано»;
//  - скрипт ідемпотентний: назву, що вже має правильний вигляд, не чіпає; назву з
//    застарілим суфіксом чи числом (наприклад, після першої версії скрипта) виправляє;
//  - запис іде однією транзакцією, і лише якщо назва в БД не змінилась з моменту читання.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';

const apply = process.argv.includes('--apply');
const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error('✗ DATABASE_URL не задана (запускайте з --env-file=.env)');
  process.exit(1);
}

const caPath = resolve(process.cwd(), process.env.DATABASE_CA_CERT_PATH ?? 'supabase-ca.crt');
const ssl = existsSync(caPath)
  ? { ca: readFileSync(caPath, 'utf8'), rejectUnauthorized: true }
  : process.env.DATABASE_SSL_REJECT_UNAUTHORIZED === 'false'
    ? { rejectUnauthorized: false }
    : undefined;

const EXTENSION = /\.(?:png|jpe?g|gif)$/i;
const OLD_SUFFIX = /_c(?:15|30)_v\d+_r\d+$/i;

/** Єдине значення групи в тексті; 0 збігів -> null, >1 різних -> 'ambiguous'. */
function single(text, regex) {
  const values = [...new Set([...text.matchAll(regex)].map((m) => m[1]))];
  if (values.length === 0) return null;
  return values.length === 1 ? values[0] : 'ambiguous';
}

/** Повертає { emId, suffix } або { problem }. */
export function buildParts(description) {
  if (!description?.trim()) return { problem: 'порожній task_description' };
  const emId = single(description, /(?<![a-z0-9])em[\s_-]*id[\s_-]*(\d+)(?![a-z0-9])/gi);
  const churn = single(description, /\bchurn[\s_-]*(15|30)\b/gi);
  const v = single(description, /(?<![a-z0-9])v[\s_-]*(\d+)(?![a-z0-9])/gi);
  const r = single(description, /(?<![a-z0-9])r[\s_-]*(\d+)(?![a-z0-9])/gi);
  const missing = [['em id', emId], ['churn', churn], ['v', v], ['r', r]].filter(([, x]) => x === null).map(([k]) => k);
  const ambiguous = [['em id', emId], ['churn', churn], ['v', v], ['r', r]].filter(([, x]) => x === 'ambiguous').map(([k]) => k);
  if (missing.length) return { problem: `не знайдено: ${missing.join(', ')}` };
  if (ambiguous.length) return { problem: `неоднозначно: ${ambiguous.join(', ')}` };
  return { emId, suffix: `_c${churn}_v${v}_r${r}` };
}

/**
 * Нова назва: початкове число -> emId, суфікс (старий, якщо був) -> новий.
 * null, якщо назва не починається з числа.
 */
export function renamed(name, emId, suffix) {
  const ext = name.match(EXTENSION)?.[0] ?? '';
  const base = name.slice(0, name.length - ext.length).replace(OLD_SUFFIX, '');
  if (!/^\d+/.test(base)) return null;
  return `${base.replace(/^\d+/, emId)}${suffix}${ext}`;
}

const client = new pg.Client({ connectionString, ssl });
await client.connect();
let exitCode = 0;
try {
  const { rows } = await client.query(
    `SELECT b.id, b.figma_image_name AS name, b.status::text AS status, b.job_id,
            j.task_description AS description, j.board::text AS board
       FROM banners b
       LEFT JOIN jobs j ON j.id = b.job_id
      ORDER BY b.created_at, b.id`,
  );

  const toRename = [];
  const skipped = { sent: [], noJob: [], already: [], problem: [], tooLong: [] };
  for (const row of rows) {
    if (row.status === 'sent' || row.status === 'sending') { skipped.sent.push(row); continue; }
    if (!row.job_id) { skipped.noJob.push(row); continue; }
    const built = buildParts(row.description);
    if (built.problem) { skipped.problem.push({ ...row, reason: built.problem }); continue; }
    const newName = renamed(row.name, built.emId, built.suffix);
    if (newName === null) { skipped.problem.push({ ...row, reason: 'назва не починається з числа' }); continue; }
    if (newName === row.name) { skipped.already.push(row); continue; }
    if (newName.length > 255) { skipped.tooLong.push(row); continue; }
    toRename.push({ ...row, newName });
  }

  console.log(`Режим: ${apply ? 'APPLY (запис у БД)' : 'DRY-RUN (нічого не пишемо)'}`);
  console.log(`Усього банерів: ${rows.length}`);
  console.log(`До перейменування: ${toRename.length}`);
  console.log(`Пропущено: sent/sending=${skipped.sent.length}, вже правильні=${skipped.already.length}, без джоби=${skipped.noJob.length}, не розібрано=${skipped.problem.length}, задовга назва=${skipped.tooLong.length}`);

  console.log('\nПриклади (до 25):');
  for (const r of toRename.slice(0, 25)) console.log(`  ${r.name}  ->  ${r.newName}    [${r.description}]`);

  if (skipped.problem.length) {
    console.log('\nНе розібрано (потрібна ручна перевірка):');
    for (const r of skipped.problem.slice(0, 50)) console.log(`  ${r.id}  "${r.name}"  ${r.reason}  [${r.description ?? ''}]`);
  }
  if (skipped.noJob.length) {
    console.log('\nБез джоби (jobId = null):');
    for (const r of skipped.noJob.slice(0, 50)) console.log(`  ${r.id}  "${r.name}"`);
  }

  // Чи лишаться дублікати назв після перейменування (серед усіх несентнутих банерів).
  const finalNames = new Map();
  for (const r of rows) {
    if (r.status === 'sent' || r.status === 'sending') continue;
    const name = toRename.find((x) => x.id === r.id)?.newName ?? r.name;
    finalNames.set(name, (finalNames.get(name) ?? 0) + 1);
  }
  const dups = [...finalNames].filter(([, n]) => n > 1);
  console.log(`\nНазв, що все ще повторюються після перейменування: ${dups.length}`);
  for (const [name, n] of dups.slice(0, 25)) console.log(`  ${n}×  ${name}`);

  if (apply && toRename.length) {
    await client.query('BEGIN');
    let updated = 0;
    for (const r of toRename) {
      const res = await client.query(
        'UPDATE banners SET figma_image_name = $1, updated_at = now() WHERE id = $2 AND figma_image_name = $3',
        [r.newName, r.id, r.name],
      );
      updated += res.rowCount;
    }
    await client.query('COMMIT');
    console.log(`\n✓ Оновлено банерів: ${updated} з ${toRename.length}`);
  } else if (!apply) {
    console.log('\nЩоб застосувати: додайте --apply');
  }
} catch (error) {
  await client.query('ROLLBACK').catch(() => {});
  console.error('✗ Помилка:', error instanceof Error ? error.message : error);
  exitCode = 1;
} finally {
  await client.end();
}
process.exit(exitCode);
