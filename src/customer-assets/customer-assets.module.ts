import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { CustomerAssetsController } from './customer-assets.controller.js';
import { CustomerAssetsService } from './customer-assets.service.js';

@Module({
  imports: [AuthModule],
  controllers: [CustomerAssetsController],
  providers: [CustomerAssetsService],
})
export class CustomerAssetsModule {}
