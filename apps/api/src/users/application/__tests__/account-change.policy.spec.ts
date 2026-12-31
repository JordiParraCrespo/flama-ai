import { ConfigService } from '@nestjs/config';
import { None, type Option, Some } from 'oxide.ts';
import { describe, expect, it, vi } from 'vitest';
import type { UserRepositoryPort } from '../../database/user.repository.port';
import type { UserEntity } from '../../domain/user.entity';
import { AccountChangePolicy } from '../account-change.policy';

/**
 * Which rows and which setting the rule is asked over; the rule itself is
 * `auth/__tests__/superadmin-protection.policy.spec.ts`.
 */
describe('AccountChangePolicy', () => {
  const roles: Record<string, string> = {
    admin: 'admin',
    superadmin: 'superadmin',
    'break-glass': 'user',
    person: 'user',
  };
  const findOneById = vi.fn(
    async (id: string): Promise<Option<UserEntity>> =>
      roles[id] ? Some({ id, role: roles[id] } as UserEntity) : None,
  );
  const policy = new AccountChangePolicy(
    { findOneById } as Pick<UserRepositoryPort, 'findOneById'> as UserRepositoryPort,
    new ConfigService({ admin: { superadminIds: ['break-glass'] } }),
  );

  it.each([
    ['admin', 'superadmin'],
    ['admin', 'break-glass'],
    // A caller whose row is gone holds nothing.
    ['deleted', 'superadmin'],
  ])('refuses %s the account of %s with USER_005', async (actor, target) => {
    await expect(policy.assertMayChange(actor, target)).rejects.toMatchObject({
      code: 'USER_005',
    });
  });

  it.each([
    ['admin', 'person'],
    ['superadmin', 'break-glass'],
    ['break-glass', 'superadmin'],
    // Not there: the command answers that.
    ['admin', 'missing'],
    // An internal caller.
    [undefined, 'superadmin'],
  ])('lets %s change the account of %s', async (actor, target) => {
    await expect(policy.assertMayChange(actor, target)).resolves.toBeUndefined();
  });
});
