import { Transform, Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

const trimToUndefined = ({ value }: { value: unknown }): unknown => (typeof value === 'string' ? value.trim() || undefined : value);

/** Query-параметри GET /customer-assets. Без фільтрів повертає всі записи, найновіші першими. */
export class FindCustomerAssetsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page: number = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit: number = 20;

  /** Точний emailId (figmaImageName банера): усі завантаження з такою назвою. */
  @IsOptional()
  @Transform(trimToUndefined)
  @IsString()
  @MaxLength(255)
  emailId?: string;

  /** Пошук за частиною emailId, без урахування регістру. */
  @IsOptional()
  @Transform(trimToUndefined)
  @IsString()
  @MaxLength(255)
  search?: string;

  /** id папки в Customer.io, у яку завантажено файл. */
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  parentFolderId?: number;
}
