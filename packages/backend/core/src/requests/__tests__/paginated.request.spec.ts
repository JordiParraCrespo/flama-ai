import { PAGINATION } from '@flama/shared';
import { ZodValidationPipe } from 'nestjs-zod';
import { describe, expect, it } from 'vitest';
import { PaginatedRequest } from '../paginated.request';

/**
 * The request an API list validates its query with holds to the shared bounds.
 * It once had a schema of its own, which a bound added to the shared one never
 * reached.
 */
describe('PaginatedRequest', () => {
  const parse = (query: Record<string, string>) =>
    new ZodValidationPipe().transform(query, { type: 'query', metatype: PaginatedRequest });

  it('reads the query strings, with the shared defaults for what is absent', () => {
    expect(parse({ page: '2' })).toEqual({ page: 2, limit: PAGINATION.DEFAULT_LIMIT });
  });

  it('refuses a page past the last one, and a limit past the largest', () => {
    expect(parse({ page: String(PAGINATION.MAX_PAGE) })).toMatchObject({
      page: PAGINATION.MAX_PAGE,
    });
    expect(() => parse({ page: String(PAGINATION.MAX_PAGE + 1) })).toThrow();
    expect(() => parse({ limit: String(PAGINATION.MAX_LIMIT + 1) })).toThrow();
  });
});
