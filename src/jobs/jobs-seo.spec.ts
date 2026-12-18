import { ValidationPipe } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { JobKind } from '../generated/prisma/client.js';
import { CreateDesignJobDto } from './dto/create-design-job.dto.js';
import { CreateJobDto } from './dto/create-job.dto.js';
import { CreateSeoJobDto } from './dto/create-seo-job.dto.js';
import { FindJobsQueryDto } from './dto/find-jobs-query.dto.js';
import { JobsService } from './jobs.service.js';

const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });

async function parse<T extends object>(cls: new () => T, plain: object, type: 'body' | 'query' = 'body'): Promise<T> {
  return pipe.transform(plain, { type, metatype: cls }) as Promise<T>;
}

const RULE_A = '11111111-1111-4111-8111-111111111111';
const RULE_B = '22222222-2222-4222-8222-222222222222';

const VALID_SEO = {
  steps: { step1: { status: 'pending' } },
  language: 'en',
  llm: 'gpt_5_6_sol',
  prompt: 'EN 6eed9bdc-4ed1-4307-9ecf-dc031c34db42',
  pageTask: 'R048 · Кено',
  ruleIds: [RULE_A, RULE_B],
};

function makeService(ruleKind: JobKind = JobKind.seo, existingRuleIds?: string[]) {
  const create = vi.fn((args: { data: Record<string, unknown> }) =>
    Promise.resolve({
      id: 'job-1',
      spend: {},
      ...args.data,
      // Prisma повертає jobRules уже як масив створених зв'язків.
      jobRules: (args.data['jobRules'] as { create?: Array<{ ruleId: string }> } | undefined)?.create ?? [],
    }),
  );
  const findMany = vi.fn().mockResolvedValue([]);
  const count = vi.fn().mockResolvedValue(0);
  const ruleFindMany = vi.fn((args: { where: { id: { in: string[] } } }) =>
    Promise.resolve(
      args.where.id.in.filter((id) => !existingRuleIds || existingRuleIds.includes(id)).map((id) => ({ id, kind: ruleKind })),
    ),
  );
  const prisma = {
    job: { create, findMany, count },
    rule: { findMany: ruleFindMany },
    $transaction: vi.fn((ops: unknown[]) => Promise.all(ops)),
  };
  const service = new JobsService(prisma as never, { emitJobUpdated: vi.fn() } as never);
  return { service, create, findMany, count };
}

describe('POST /jobs/seo — CreateSeoJobDto', () => {
  it('приймає чотири основні поля + steps', async () => {
    await expect(parse(CreateSeoJobDto, VALID_SEO)).resolves.toMatchObject({ language: 'en', pageTask: 'R048 · Кено' });
  });

  it('обрізає пробіли навколо рядків', async () => {
    const dto = await parse(CreateSeoJobDto, { ...VALID_SEO, prompt: '  EN abc  ' });
    expect(dto.prompt).toBe('EN abc');
  });

  it.each(['language', 'llm', 'prompt', 'pageTask', 'steps', 'ruleIds'])('відхиляє відсутнє поле %s', async (field) => {
    const { [field]: _omitted, ...rest } = VALID_SEO as Record<string, unknown>;
    await expect(parse(CreateSeoJobDto, rest)).rejects.toThrow();
  });

  it('відхиляє поля communication-джоби і клієнтський kind як зайві', async () => {
    await expect(parse(CreateSeoJobDto, { ...VALID_SEO, board: 'ONBOARDING' })).rejects.toThrow();
    await expect(parse(CreateSeoJobDto, { ...VALID_SEO, kind: 'communication' })).rejects.toThrow();
    await expect(parse(CreateSeoJobDto, { ...VALID_SEO, runDate: '2026-10-14T00:00:00Z' })).rejects.toThrow();
  });

  it('ruleIds: непорожній масив унікальних UUID', async () => {
    await expect(parse(CreateSeoJobDto, { ...VALID_SEO, ruleIds: [] })).rejects.toThrow();
    await expect(parse(CreateSeoJobDto, { ...VALID_SEO, ruleIds: ['not-a-uuid'] })).rejects.toThrow();
    await expect(parse(CreateSeoJobDto, { ...VALID_SEO, ruleIds: [RULE_A, RULE_A] })).rejects.toThrow();
  });

  it('відхиляє некоректний код мови', async () => {
    await expect(parse(CreateSeoJobDto, { ...VALID_SEO, language: 'English language' })).rejects.toThrow();
    await expect(parse(CreateSeoJobDto, { ...VALID_SEO, language: 'E' })).rejects.toThrow();
  });
});

describe('JobsService.createSeo', () => {
  it('виставляє kind=seo, runnedById, runDate і нормалізує language', async () => {
    const { service, create } = makeService();
    const dto = await parse(CreateSeoJobDto, VALID_SEO);

    await service.createSeo(dto, 'user-1');

    const { data } = create.mock.calls[0]![0] as { data: Record<string, unknown> };
    expect(data).toMatchObject({
      kind: JobKind.seo,
      language: 'EN',
      llm: 'gpt_5_6_sol',
      prompt: 'EN 6eed9bdc-4ed1-4307-9ecf-dc031c34db42',
      pageTask: 'R048 · Кено',
      runnedById: 'user-1',
    });
    expect(data['runDate']).toBeInstanceOf(Date);
    expect(data['jobRules']).toEqual({ create: [{ ruleId: RULE_A }, { ruleId: RULE_B }] });
    expect(data).not.toHaveProperty('board');
    expect(data).not.toHaveProperty('messageType');
  });
});

describe('JobsService — вид правил у ruleIds', () => {
  it('SEO-джоба відхиляє communication-правила', async () => {
    const { service, create } = makeService(JobKind.communication);
    await expect(service.createSeo(await parse(CreateSeoJobDto, VALID_SEO), 'user-1')).rejects.toThrow('kind "seo"');
    expect(create).not.toHaveBeenCalled();
  });

  it('SEO-джоба відхиляє неіснуючі правила', async () => {
    const { service, create } = makeService(JobKind.seo, [RULE_A]);
    await expect(service.createSeo(await parse(CreateSeoJobDto, VALID_SEO), 'user-1')).rejects.toThrow('do not exist');
    expect(create).not.toHaveBeenCalled();
  });

  it('communication-джоба відхиляє SEO-правила', async () => {
    const { service, create } = makeService(JobKind.seo);
    const dto = {
      steps: { step1: { status: 'pending' } },
      jobType: 'x',
      taskStatus: 'new',
      messageType: 'email',
      board: 'ONBOARDING',
      taskDescription: 'd',
      ruleIds: [RULE_A],
      sm: '33333333-3333-4333-8333-333333333333',
      llm: 'm',
    };
    await expect(service.create(dto as never, 'user-1')).rejects.toThrow('kind "communication"');
    expect(create).not.toHaveBeenCalled();
  });
});

describe('GET /jobs — фільтр kind', () => {
  it('за замовчуванням повертає лише communication', async () => {
    const { service, findMany } = makeService();
    await service.findAll(await parse(FindJobsQueryDto, {}, 'query'));
    expect((findMany.mock.calls[0]![0] as { where: { kind: JobKind } }).where.kind).toBe(JobKind.communication);
  });

  it('kind=seo фільтрує SEO-джоби; невідомий kind — помилка', async () => {
    const { service, findMany } = makeService();
    await service.findAll(await parse(FindJobsQueryDto, { kind: 'seo' }, 'query'));
    expect((findMany.mock.calls[0]![0] as { where: { kind: JobKind } }).where.kind).toBe(JobKind.seo);
    await expect(parse(FindJobsQueryDto, { kind: 'other' }, 'query')).rejects.toThrow();
  });
});

describe('GET /jobs/:id — JobsService.findOne', () => {
  const makeFindOneService = (row: Record<string, unknown> | null) => {
    const findUnique = vi.fn().mockResolvedValue(row);
    const service = new JobsService({ job: { findUnique } } as never, { emitJobUpdated: vi.fn() } as never);
    return { service, findUnique };
  };

  it('повертає джобу разом із правилами, включно з SEO-полями', async () => {
    const { service, findUnique } = makeFindOneService({
      id: 'job-1',
      kind: JobKind.seo,
      spend: {},
      language: 'en',
      pageTask: 'R048',
      jobRules: [{ ruleId: RULE_A }],
    });

    const result = await service.findOne('job-1');

    expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'job-1' } }));
    expect(result).toMatchObject({ id: 'job-1', kind: JobKind.seo, language: 'en', pageTask: 'R048' });
  });

  it('кидає 404, якщо джоби немає', async () => {
    const { service } = makeFindOneService(null);
    await expect(service.findOne('missing')).rejects.toThrow('Job "missing" not found');
  });
});

const VALID_DESIGN = { taskDescription: 'Банер до Кено, 3 розміри' };

describe('POST /jobs/design — CreateDesignJobDto', () => {
  it('приймає лише taskDescription й обрізає пробіли', async () => {
    const dto = await parse(CreateDesignJobDto, { taskDescription: '  Банер  ' });
    expect(dto.taskDescription).toBe('Банер');
  });

  it('taskDescription обов\'язкове й не може бути порожнім', async () => {
    await expect(parse(CreateDesignJobDto, {})).rejects.toThrow();
    await expect(parse(CreateDesignJobDto, { taskDescription: '   ' })).rejects.toThrow();
  });

  it('відхиляє будь-які інші поля як зайві (steps, llm, kind, SEO, communication, ruleIds)', async () => {
    const extras = [{ steps: { a: 1 } }, { llm: 'x' }, { kind: 'design' }, { language: 'en' }, { prompt: 'x' }, { pageTask: 'x' }, { board: 'ONBOARDING' }, { ruleIds: [RULE_A] }];
    for (const extra of extras) {
      await expect(parse(CreateDesignJobDto, { ...VALID_DESIGN, ...extra }), JSON.stringify(extra)).rejects.toThrow();
    }
  });
});

describe('JobsService.createDesign', () => {
  it('виставляє kind=design, порожні steps, runnedById, runDate; llm, правил і полів інших видів немає', async () => {
    const { service, create } = makeService();
    const dto = await parse(CreateDesignJobDto, VALID_DESIGN);

    const result = await service.createDesign(dto, 'user-1');

    const { data } = create.mock.calls[0]![0] as { data: Record<string, unknown> };
    expect(data).toMatchObject({
      kind: JobKind.design,
      steps: {},
      taskDescription: 'Банер до Кено, 3 розміри',
      runnedById: 'user-1',
    });
    expect(data['runDate']).toBeInstanceOf(Date);
    for (const absent of ['llm', 'jobRules', 'language', 'prompt', 'pageTask', 'board', 'messageType']) {
      expect(data, absent).not.toHaveProperty(absent);
    }
    expect(result).toMatchObject({ kind: JobKind.design, taskDescription: 'Банер до Кено, 3 розміри', ruleIds: [] });
  });

  it('GET /jobs?kind=design приймається фільтром', async () => {
    await expect(parse(FindJobsQueryDto, { kind: 'design' }, 'query')).resolves.toMatchObject({ kind: JobKind.design });
  });
});

describe('POST /jobs — нові task-статуси оновлення HTML листа', () => {
  const FULL_COMMUNICATION = {
    steps: { step1: { status: 'pending' } },
    jobType: 'welcome',
    taskStatus: 'new',
    messageType: 'email',
    board: 'ONBOARDING',
    taskDescription: 'Опис',
    ruleIds: [RULE_A],
    sm: '33333333-3333-4333-8333-333333333333',
    llm: 'm',
  };

  it.each(['welcome_email_html_update', 'system_email_html_update', 'churn_15_html_update', 'churn_30_html_update'])('%s: достатньо taskStatus і taskDescription', async (taskStatus) => {
    const dto = await parse(CreateJobDto, { taskStatus, taskDescription: 'Оновити лист' });
    expect(dto).toMatchObject({ taskStatus, taskDescription: 'Оновити лист' });
    expect(dto.isBannerUpdate).toBeUndefined();
  });

  it('isBannerUpdate необов\'язковий: true і false проходять, не-boolean відхиляється', async () => {
    const base = { taskStatus: 'welcome_email_html_update', taskDescription: 'd' };
    await expect(parse(CreateJobDto, { ...base, isBannerUpdate: true })).resolves.toMatchObject({ isBannerUpdate: true });
    await expect(parse(CreateJobDto, { ...base, isBannerUpdate: false })).resolves.toMatchObject({ isBannerUpdate: false });
    await expect(parse(CreateJobDto, { ...base, isBannerUpdate: 'yes' })).rejects.toThrow();
  });

  it('taskDescription для цих статусів лишається обов\'язковим', async () => {
    await expect(parse(CreateJobDto, { taskStatus: 'system_email_html_update' })).rejects.toThrow();
    await expect(parse(CreateJobDto, { taskStatus: 'system_email_html_update', taskDescription: '' })).rejects.toThrow();
  });

  it('порожні плейсхолдери решти полів для цих статусів не валять валідацію', async () => {
    await expect(
      parse(CreateJobDto, { taskStatus: 'welcome_email_html_update', taskDescription: 'd', steps: {}, jobType: '', messageType: '', board: '', ruleIds: [], sm: '', llm: '' }),
    ).resolves.toMatchObject({ taskStatus: 'welcome_email_html_update' });
  });

  it('для звичайних статусів усе по-старому: без jobType/steps/... валідація падає', async () => {
    await expect(parse(CreateJobDto, { taskStatus: 'new', taskDescription: 'd' })).rejects.toThrow();
    await expect(parse(CreateJobDto, FULL_COMMUNICATION)).resolves.toMatchObject({ taskStatus: 'new' });
    await expect(parse(CreateJobDto, { ...FULL_COMMUNICATION, taskStatus: 'bogus' })).rejects.toThrow();
  });

  it('невідомі поля, як і раніше, відхиляються', async () => {
    await expect(parse(CreateJobDto, { taskStatus: 'welcome_email_html_update', taskDescription: 'd', foo: 1 })).rejects.toThrow();
  });
});

describe('JobsService.create — оновлення HTML листа', () => {
  it('зберігає лише taskDescription і isBannerUpdate; kind communication, порожні steps, без правил і полів решти', async () => {
    const { service, create } = makeService(JobKind.communication);
    const dto = await parse(CreateJobDto, { taskStatus: 'welcome_email_html_update', taskDescription: 'Оновити', isBannerUpdate: true });

    const result = await service.create(dto, 'user-1');

    const { data } = create.mock.calls[0]![0] as { data: Record<string, unknown> };
    expect(data).toMatchObject({
      kind: JobKind.communication,
      steps: {},
      taskStatus: 'welcome_email_html_update',
      taskDescription: 'Оновити',
      isBannerUpdate: true,
      runnedById: 'user-1',
    });
    expect(data['runDate']).toBeInstanceOf(Date);
    for (const absent of ['jobType', 'messageType', 'board', 'sm', 'llm', 'jobRules', 'glossaryId']) {
      expect(data, absent).not.toHaveProperty(absent);
    }
    expect(result).toMatchObject({ taskStatus: 'welcome_email_html_update', isBannerUpdate: true, ruleIds: [] });
  });

  it('без isBannerUpdate записується false', async () => {
    const { service, create } = makeService(JobKind.communication);
    await service.create(await parse(CreateJobDto, { taskStatus: 'system_email_html_update', taskDescription: 'd' }), 'user-1');
    expect((create.mock.calls[0]![0] as { data: Record<string, unknown> }).data['isBannerUpdate']).toBe(false);
  });

  it('ігнорує передані зайві поля (steps, ruleIds, sm, llm) і не звертається до правил', async () => {
    const { service, create } = makeService(JobKind.communication);
    const dto = await parse(CreateJobDto, {
      taskStatus: 'welcome_email_html_update',
      taskDescription: 'd',
      steps: { a: 1 },
      jobType: 'x',
      messageType: 'email',
      board: 'ONBOARDING',
      ruleIds: [RULE_A],
      sm: '33333333-3333-4333-8333-333333333333',
      llm: 'm',
    });
    await service.create(dto, 'user-1');
    const { data } = create.mock.calls[0]![0] as { data: Record<string, unknown> };
    expect(data['steps']).toEqual({});
    for (const absent of ['jobType', 'messageType', 'board', 'sm', 'llm', 'jobRules']) {
      expect(data, absent).not.toHaveProperty(absent);
    }
  });

  it('isBannerUpdate: true для звичайного статусу → 400, джоба не створюється', async () => {
    const { service, create } = makeService(JobKind.communication);
    const dto = {
      steps: { step1: { status: 'pending' } },
      jobType: 'x',
      taskStatus: 'new',
      messageType: 'email',
      board: 'ONBOARDING',
      taskDescription: 'd',
      ruleIds: [RULE_A],
      sm: '33333333-3333-4333-8333-333333333333',
      llm: 'm',
      isBannerUpdate: true,
    };
    await expect(service.create(dto as never, 'user-1')).rejects.toThrow('isBannerUpdate');
    expect(create).not.toHaveBeenCalled();
  });

  it('isBannerUpdate: false для звичайного статусу дозволено й не ламає створення', async () => {
    const { service, create } = makeService(JobKind.communication);
    const dto = {
      steps: { step1: { status: 'pending' } },
      jobType: 'x',
      taskStatus: 'new',
      messageType: 'email',
      board: 'ONBOARDING',
      taskDescription: 'd',
      ruleIds: [RULE_A],
      sm: '33333333-3333-4333-8333-333333333333',
      llm: 'm',
      isBannerUpdate: false,
    };
    await expect(service.create(dto as never, 'user-1')).resolves.toBeDefined();
    expect(create).toHaveBeenCalledTimes(1);
  });
});

describe('CreateJobDto — language і short_communication_update', () => {
  const FULL = {
    steps: { s1: { status: 'pending' } },
    jobType: 'KYC Success v1',
    taskStatus: 'new',
    messageType: 'email',
    board: 'ONBOARDING',
    taskDescription: 'Опис',
    ruleIds: [RULE_A],
    sm: '33333333-3333-4333-8333-333333333333',
    llm: 'm',
  };
  const SHORT = { steps: { s1: { status: 'pending' } }, jobType: 'KYC Success v1', taskStatus: 'short_communication_update', messageType: 'whatsapp' };

  it('language необов\'язкове для звичайних статусів і обрізає пробіли', async () => {
    await expect(parse(CreateJobDto, FULL)).resolves.toBeDefined();
    await expect(parse(CreateJobDto, { ...FULL, language: ' en ' })).resolves.toMatchObject({ language: 'en' });
    await expect(parse(CreateJobDto, { ...FULL, language: 'e' })).rejects.toThrow();
    await expect(parse(CreateJobDto, { ...FULL, language: 'english' })).rejects.toThrow();
    await expect(parse(CreateJobDto, { ...FULL, language: 'E1' })).rejects.toThrow();
  });

  it.each(['mobile_push', 'whatsapp'])('messageType %s приймається', async (messageType) => {
    await expect(parse(CreateJobDto, { ...FULL, messageType })).resolves.toMatchObject({ messageType });
    await expect(parse(FindJobsQueryDto, { jobType: messageType }, 'query')).resolves.toMatchObject({ jobType: [messageType] });
  });

  it('short_communication_update: достатньо steps, jobType, messageType (language необов\'язкова)', async () => {
    await expect(parse(CreateJobDto, SHORT)).resolves.toMatchObject({ taskStatus: 'short_communication_update' });
    await expect(parse(CreateJobDto, { ...SHORT, language: 'EN' })).resolves.toMatchObject({ language: 'EN' });
  });

  it('short_communication_update: jobType, messageType і steps лишаються обов\'язковими', async () => {
    for (const missing of ['steps', 'jobType', 'messageType']) {
      const { [missing]: _omit, ...rest } = SHORT as Record<string, unknown>;
      await expect(parse(CreateJobDto, rest), missing).rejects.toThrow();
    }
    await expect(parse(CreateJobDto, { ...SHORT, messageType: 'bogus' })).rejects.toThrow();
  });

  it('для решти статусів board, taskDescription, ruleIds, sm, llm обов\'язкові, як і раніше', async () => {
    for (const missing of ['board', 'taskDescription', 'ruleIds', 'sm', 'llm']) {
      const { [missing]: _omit, ...rest } = FULL as Record<string, unknown>;
      await expect(parse(CreateJobDto, rest), missing).rejects.toThrow();
    }
  });
});

describe('JobsService.create — language і short_communication_update', () => {
  it('communication-джоба зберігає language у верхньому регістрі, без language — undefined', async () => {
    const { service, create } = makeService(JobKind.communication);
    const base = {
      steps: { s1: { status: 'pending' } },
      jobType: 'KYC Success v1',
      taskStatus: 'new',
      messageType: 'mobile_push',
      board: 'ONBOARDING',
      taskDescription: 'Опис',
      ruleIds: [RULE_A],
      sm: '33333333-3333-4333-8333-333333333333',
      llm: 'm',
    };
    await service.create(await parse(CreateJobDto, { ...base, language: 'en' }), 'user-1');
    await service.create(await parse(CreateJobDto, base), 'user-1');
    expect((create.mock.calls[0]![0] as { data: Record<string, unknown> }).data).toMatchObject({ language: 'EN', messageType: 'mobile_push' });
    expect((create.mock.calls[1]![0] as { data: Record<string, unknown> }).data['language']).toBeUndefined();
  });

  it('short_communication_update: зберігає лише steps, jobType, messageType, language; без правил і решти полів', async () => {
    const { service, create } = makeService(JobKind.communication);
    const dto = await parse(CreateJobDto, {
      steps: { s1: { status: 'pending' } },
      jobType: 'KYC Success v1',
      taskStatus: 'short_communication_update',
      messageType: 'whatsapp',
      language: 'en',
      board: 'ONBOARDING',
    } as object);
    // board для цього статусу не валідується, тож не перевіряємо його значення, лише що воно не зберігається
    const result = await service.create(dto, 'user-1');

    const { data } = create.mock.calls[0]![0] as { data: Record<string, unknown> };
    expect(data).toMatchObject({
      kind: JobKind.communication,
      steps: { s1: { status: 'pending' } },
      jobType: 'KYC Success v1',
      taskStatus: 'short_communication_update',
      messageType: 'whatsapp',
      language: 'EN',
      runnedById: 'user-1',
    });
    expect(data['runDate']).toBeInstanceOf(Date);
    for (const absent of ['board', 'taskDescription', 'sm', 'llm', 'jobRules', 'isBannerUpdate']) {
      expect(data, absent).not.toHaveProperty(absent);
    }
    expect(result).toMatchObject({ taskStatus: 'short_communication_update', ruleIds: [] });
  });

  it('isBannerUpdate: true для short_communication_update відхиляється', async () => {
    const { service } = makeService(JobKind.communication);
    const dto = await parse(CreateJobDto, {
      steps: { s1: 1 },
      jobType: 'x',
      taskStatus: 'short_communication_update',
      messageType: 'whatsapp',
      isBannerUpdate: true,
    });
    await expect(service.create(dto, 'user-1')).rejects.toThrow();
  });
});

