/** Файл (банер), завантажений у Customer.io. */
export class CustomerAssetResponseDto {
  id!: string;
  /** figmaImageName завантаженого банера (без розширення). */
  emailId!: string;
  /** id asset-а в Customer.io. */
  externalId!: number;
  /** Ім'я asset-а в Customer.io (з розширенням). */
  name!: string | null;
  /** Посилання/шлях файлу в Customer.io; null, якщо API його не віддав. */
  path!: string | null;
  /** id папки в Customer.io; null — корінь. */
  parentFolderId!: number | null;
  sizeBytes!: number | null;
  createdAt!: Date;
}

export class PaginatedCustomerAssetsResponseDto {
  items!: CustomerAssetResponseDto[];
  /** Кількість записів, що відповідають фільтрам (не загальна кількість у системі). */
  total!: number;
  page!: number;
  limit!: number;
}
