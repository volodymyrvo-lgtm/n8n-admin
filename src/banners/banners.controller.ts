import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBody, ApiConflictResponse, ApiConsumes, ApiOkResponse } from '@nestjs/swagger';
import { DeletedCountResponseDto } from '../common/dto/deleted-count-response.dto.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { ApiKeyGuard } from '../auth/guards/api-key.guard.js';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { Role } from '../generated/prisma/client.js';
import { BannersSendService } from './banners-send.service.js';
import { BannersService, MAX_BANNER_BYTES, type UploadedBannerFile } from './banners.service.js';
import { BannerListItemDto, BannerResponseDto, DeleteBannersResponseDto, PaginatedBannersResponseDto, SendBannersResponseDto } from './dto/banner-response.dto.js';
import { CreateBannerDto } from './dto/create-banner.dto.js';
import { DeleteBannersDto } from './dto/delete-banners.dto.js';
import { FindBannersQueryDto } from './dto/find-banners-query.dto.js';
import { ReplaceBannerDto } from './dto/replace-banner.dto.js';
import { SendBannersDto } from './dto/send-banners.dto.js';

@Controller('banners')
export class BannersController {
  constructor(
    private readonly bannersService: BannersService,
    private readonly bannersSendService: BannersSendService,
  ) {}

  /**
   * n8n завантажує PNG банера. multipart/form-data: поле "file" (PNG, до
   * 10 МБ), текстові figmaImageName і необов'язковий jobId. Авторизація —
   * X-API-Key, як і в решти машинних маршрутів (без ролей).
   *
   * Якщо передано jobId, назва figmaImageName перебудовується за task_description
   * джоби (число з «em id» / «push id», суфікс _c15|_c30_v<N>_r<N>, для push ще
   * _p), див. banner-name.ts. Якщо опис неповний, назва лишається як прийшла.
   * У відповіді поле figmaImageName вже з підсумковою назвою.
   */
  @Post()
  @UseGuards(ApiKeyGuard)
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file', 'figmaImageName'],
      properties: {
        file: { type: 'string', format: 'binary', description: 'PNG, до 10 МБ' },
        figmaImageName: { type: 'string', maxLength: 255, description: 'Назва фрейму/картинки у Figma. З jobId бекенд перебудовує її за описом джоби (число з em/push id, суфікс _c30_v2_r10, для push _p)' },
        jobId: { type: 'string', format: 'uuid', description: 'Джоба, що породила банер (необов\'язково)' },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_BANNER_BYTES, files: 1 } }))
  @HttpCode(HttpStatus.CREATED)
  create(@Body() dto: CreateBannerDto, @UploadedFile() file: UploadedBannerFile | undefined): Promise<BannerResponseDto> {
    return this.bannersService.create(dto, file);
  }

  /**
   * Список банерів для фронта (JWT). Доступний будь-якій ролі, як і GET /jobs.
   * Фільтри: ?status=pending,rejected, ?jobId=, ?search=, ?page=, ?limit=.
   * Кожен елемент містить imageUrl — тимчасове посилання на картинку.
   */
  @Get()
  @UseGuards(JwtAuthGuard)
  findAll(@Query() query: FindBannersQueryDto): Promise<PaginatedBannersResponseDto> {
    return this.bannersService.findAll(query);
  }

  /** Видаляє один банер разом із файлом у Storage. Лише admin (як і решта видалень). 404, якщо банера немає. */
  @Delete(':id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.admin)
  @HttpCode(HttpStatus.NO_CONTENT)
  remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    return this.bannersService.remove(id);
  }

  /**
   * Заміна картинки банера вручну (лише admin). multipart/form-data: поле
   * "file" (новий PNG, до 10 МБ) і необов'язкове figmaImageName. Новий файл
   * замінює старий у Storage, рядок у БД оновлюється, статус стає pending.
   * 404 — банера немає, 409 — він зараз відправляється або вже sent.
   * Відповідь — оновлений банер з новим imageUrl.
   */
  @Put(':id/image')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.admin)
  @ApiConflictResponse({ description: 'Банер зараз відправляється або вже sent' })
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary', description: 'Новий PNG, до 10 МБ' },
        figmaImageName: { type: 'string', maxLength: 255, description: 'Нова назва (необов\'язково, інакше лишається попередня)' },
      },
    },
  })
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_BANNER_BYTES, files: 1 } }))
  replaceImage(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ReplaceBannerDto,
    @UploadedFile() file: UploadedBannerFile | undefined,
  ): Promise<BannerListItemDto> {
    return this.bannersService.replaceImage(id, dto, file);
  }

  /**
   * Відправляє банери в Customer.io по одному (лише admin). Body (усе
   * необов'язково): { parentId, ids }. Без ids — усі, що ще не sent. Після
   * успіху файл видаляється зі Storage, а банер — з бази (відомості про
   * завантажений файл лишаються в customer_assets). Якщо за час запиту
   * не встигли всі, у відповіді remaining > 0 — фронт повторює виклик.
   */
  @Post('send')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.admin)
  @ApiConflictResponse({ description: 'Відправка вже виконується' })
  @HttpCode(HttpStatus.OK)
  send(@Body() dto: SendBannersDto): Promise<SendBannersResponseDto> {
    return this.bannersSendService.send(dto);
  }

  /**
   * Видаляє лише вказані банери (кнопка «decline selected»), решту не чіпає.
   * Body: { ids: [uuid, ...] }, від 1 до 500. Лише admin. Неіснуючі id не дають
   * помилки, а повертаються в notFoundIds. Це POST, а не DELETE з body: деякі
   * клієнти й проксі відкидають body у DELETE.
   */
  @Post('bulk-delete')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.admin)
  @HttpCode(HttpStatus.OK)
  removeMany(@Body() dto: DeleteBannersDto): Promise<DeleteBannersResponseDto> {
    return this.bannersService.removeMany(dto.ids);
  }

  /** Видаляє всі банери разом із файлами. Деструктивна масова операція — лише admin. */
  @Delete()
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(Role.admin)
  @ApiOkResponse({ type: DeletedCountResponseDto })
  removeAll(): Promise<{ deletedCount: number }> {
    return this.bannersService.removeAll();
  }
}
