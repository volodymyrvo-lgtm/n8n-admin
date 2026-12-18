import { Injectable } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { PaginatedCustomerAssetsResponseDto } from './dto/customer-asset-response.dto.js';
import type { FindCustomerAssetsQueryDto } from './dto/find-customer-assets-query.dto.js';

@Injectable()
export class CustomerAssetsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Список із пагінацією, найновіші першими. Записи наповнює відправка банерів у Customer.io. */
  async findAll(query: FindCustomerAssetsQueryDto): Promise<PaginatedCustomerAssetsResponseDto> {
    const where: Prisma.CustomerAssetWhereInput = {
      emailId: query.emailId,
      parentFolderId: query.parentFolderId,
      ...(query.search ? { AND: [{ emailId: { contains: query.search, mode: 'insensitive' } }] } : {}),
    };

    const [items, total] = await this.prisma.$transaction([
      this.prisma.customerAsset.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.prisma.customerAsset.count({ where }),
    ]);

    return { items, total, page: query.page, limit: query.limit };
  }
}
