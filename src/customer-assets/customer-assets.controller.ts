import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { CustomerAssetsService } from './customer-assets.service.js';
import { PaginatedCustomerAssetsResponseDto } from './dto/customer-asset-response.dto.js';
import { FindCustomerAssetsQueryDto } from './dto/find-customer-assets-query.dto.js';

@Controller('customer-assets')
export class CustomerAssetsController {
  constructor(private readonly customerAssetsService: CustomerAssetsService) {}

  /**
   * Файли, завантажені в Customer.io (JWT, будь-яка роль). Найновіші першими.
   * Фільтри: ?emailId= (точна назва банера), ?search= (частина emailId),
   * ?parentFolderId= (папка в Customer.io), ?page=, ?limit=.
   */
  @Get()
  @UseGuards(JwtAuthGuard)
  findAll(@Query() query: FindCustomerAssetsQueryDto): Promise<PaginatedCustomerAssetsResponseDto> {
    return this.customerAssetsService.findAll(query);
  }
}
