import { ValidationPipe } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { CustomerAssetsService } from './customer-assets.service.js';
import { FindCustomerAssetsQueryDto } from './dto/find-customer-assets-query.dto.js';

const pipe = new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true });
const parseQuery = (plain: object) => pipe.transform(plain, { type: 'query', metatype: FindCustomerAssetsQueryDto }) as Promise<FindCustomerAssetsQueryDto>;

describe('GET /customer-assets — FindCustomerAssetsQueryDto', () => {
  it('за замовчуванням page=1, limit=20; рядки з query перетворюються на числа', async () => {
    await expect(parseQuery({})).resolves.toMatchObject({ page: 1, limit: 20 });
    await expect(parseQuery({ page: '3', limit: '50', parentFolderId: '12' })).resolves.toMatchObject({ page: 3, limit: 50, parentFolderId: 12 });
  });

  it('обрізає пробіли, порожні фільтри вважає незаданими', async () => {
    await expect(parseQuery({ emailId: '  194_az_c30_v2_r10 ', search: '  194 ' })).resolves.toMatchObject({ emailId: '194_az_c30_v2_r10', search: '194' });
    const empty = await parseQuery({ emailId: '   ', search: '' });
    expect(empty.emailId).toBeUndefined();
    expect(empty.search).toBeUndefined();
  });

  it('відхиляє хибні page/limit/parentFolderId і зайві параметри', async () => {
    await expect(parseQuery({ page: '0' })).rejects.toThrow();
    await expect(parseQuery({ limit: '101' })).rejects.toThrow();
    await expect(parseQuery({ parentFolderId: 'abc' })).rejects.toThrow();
    await expect(parseQuery({ parentFolderId: '-1' })).rejects.toThrow();
    await expect(parseQuery({ foo: 1 })).rejects.toThrow();
  });
});

describe('CustomerAssetsService.findAll', () => {
  const row = (n: number) => ({
    id: `id-${n}`,
    emailId: `194_az_c30_v2_r${n}`,
    externalId: 5800 + n,
    name: `194_az_c30_v2_r${n}.png`,
    path: `https://assets.example/${n}.png`,
    parentFolderId: 12,
    sizeBytes: 1000,
    createdAt: new Date(),
  });

  function make(rows = [row(1), row(2)], total = 7) {
    const findMany = vi.fn().mockResolvedValue(rows);
    const count = vi.fn().mockResolvedValue(total);
    const prisma = { customerAsset: { findMany, count }, $transaction: vi.fn((ops: unknown[]) => Promise.all(ops)) };
    return { service: new CustomerAssetsService(prisma as never), findMany, count };
  }

  it('віддає сторінку з total, page і limit; найновіші першими', async () => {
    const { service, findMany } = make();
    const result = await service.findAll({ page: 2, limit: 5 });

    expect(result).toMatchObject({ total: 7, page: 2, limit: 5 });
    expect(result.items).toHaveLength(2);
    expect(findMany.mock.calls[0]![0]).toMatchObject({ skip: 5, take: 5, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  });

  it('фільтри: emailId точно, search частково без урахування регістру, parentFolderId; count з тим самим where', async () => {
    const { service, findMany, count } = make();
    await service.findAll({ page: 1, limit: 20, emailId: '194_az_c30_v2_r10', search: '194', parentFolderId: 12 });

    const where = (findMany.mock.calls[0]![0] as { where: unknown }).where;
    expect(where).toEqual({ emailId: '194_az_c30_v2_r10', parentFolderId: 12, AND: [{ emailId: { contains: '194', mode: 'insensitive' } }] });
    expect(count).toHaveBeenCalledWith({ where });
  });

  it('без фільтрів where не містить умов', async () => {
    const { service, findMany } = make();
    await service.findAll({ page: 1, limit: 20 });
    const where = (findMany.mock.calls[0]![0] as { where: Record<string, unknown> }).where;
    expect(where['emailId']).toBeUndefined();
    expect(where['parentFolderId']).toBeUndefined();
    expect(where['AND']).toBeUndefined();
  });
});
