import { paginationSchema } from '@flama/shared';
import { createZodDto } from 'nestjs-zod';

export { paginationSchema };

export class PaginatedRequest extends createZodDto(paginationSchema) {}
