import { APIError } from 'better-auth/api';

/** Where a person names their own account through Better Auth, past our request schemas. */
const NAMING_PATHS = new Set(['/sign-up/email', '/update-user']);
const NAME_FIELDS = ['name', 'firstName', 'lastName'] as const;

/**
 * Refuses a blank name on Better Auth's own routes, as the sign-up form does.
 * Someone with no last name clears it through `PATCH /profile`. A field that is
 * not there, or is not text, is left to Better Auth, which knows which of them
 * it needs.
 */
export function refuseBlankName(path: string | undefined, body: unknown): void {
  if (!path || !NAMING_PATHS.has(path) || typeof body !== 'object' || body === null) return;
  const fields = body as Record<string, unknown>;
  const blank = NAME_FIELDS.find((field) => {
    const value = fields[field];
    return typeof value === 'string' && value.trim() === '';
  });
  if (!blank) return;
  throw new APIError('BAD_REQUEST', { code: 'BLANK_NAME', message: `${blank} cannot be blank` });
}
