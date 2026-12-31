import { registerAs } from '@nestjs/config';

/**
 * `BETTER_AUTH_ADMIN_USER_IDS`: the break-glass superadmins, named by user id
 * whatever their `role`, so the first one exists before any role is assigned.
 * A function as well as a config section because the Better Auth instance is
 * built before Nest is.
 */
export function superadminIdsFromEnv(): string[] {
  return (process.env.BETTER_AUTH_ADMIN_USER_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
}

export const adminConfig = registerAs('admin', () => ({
  superadminIds: superadminIdsFromEnv(),
}));
