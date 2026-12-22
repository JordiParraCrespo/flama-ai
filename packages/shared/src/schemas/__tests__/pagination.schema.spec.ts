import { describe, expect, it } from 'vitest';
import { PAGINATION } from '../../constants';
import { paginationSchema } from '../pagination.schema';

/**
 * The page bound every offset list shares. Without it the only limit is the
 * largest safe integer, and a page no list has is queried for.
 */
describe('paginationSchema', () => {
  it('takes the last page and refuses the one after it', () => {
    expect(paginationSchema.safeParse({ page: String(PAGINATION.MAX_PAGE) }).success).toBe(true);
    expect(paginationSchema.safeParse({ page: String(PAGINATION.MAX_PAGE + 1) }).success).toBe(
      false,
    );
  });
});
