import { AppError } from '@flama/backend-core';
import { None, Some } from 'oxide.ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountChangePort } from '../../../application/account-change.port';
import type { UserRepositoryPort } from '../../../database/user.repository.port';
import { UserEntity } from '../../../domain/user.entity';
import { UserErrors } from '../../../domain/user.errors';
import { Email } from '../../../domain/value-objects/email.value-object';
import { UpdateUserCommand } from '../update-user.command';
import { UpdateUserCommandHandler } from '../update-user.command-handler';

function makeUser(): UserEntity {
  return UserEntity.create({
    id: 'user-uuid',
    props: {
      email: new Email({ value: 'test@example.com' }),
      firstName: 'Test',
      lastName: 'User',
      phone: null,
      jobTitle: null,
      avatarUrl: null,
      role: 'user',
      isActive: true,
      emailVerified: true,
      twoFactorEnabled: false,
      hasPassword: true,
    },
  });
}

describe('UpdateUserCommandHandler', () => {
  let service: UpdateUserCommandHandler;
  let accountChange: AccountChangePort;
  let repo: Pick<UserRepositoryPort, 'edit'>;
  let user: UserEntity;

  beforeEach(() => {
    user = makeUser();
    repo = {
      edit: vi.fn().mockImplementation(async (_id, change) => {
        change(user);
        return Some(user);
      }),
    };
    accountChange = { assertMayChange: vi.fn().mockResolvedValue(undefined) };
    service = new UpdateUserCommandHandler(repo as UserRepositoryPort, accountChange);
  });

  it('applies the profile update through the aggregate, inside the edit', async () => {
    const id = await service.execute(
      new UpdateUserCommand({
        actorId: null,
        userId: 'user-uuid',
        firstName: 'Updated',
        isActive: false,
      }),
    );

    expect(id).toBe('user-uuid');
    expect(repo.edit).toHaveBeenCalledExactlyOnceWith('user-uuid', expect.any(Function));
    expect(user.firstName).toBe('Updated');
    expect(user.isActive).toBe(false);
    // Unchanged fields are preserved.
    expect(user.lastName).toBe('User');
  });

  it('throws NOT_FOUND when the user does not exist', async () => {
    vi.mocked(repo.edit).mockResolvedValue(None);

    await expect(
      service.execute(new UpdateUserCommand({ actorId: null, userId: 'bad-uuid', firstName: 'X' })),
    ).rejects.toMatchObject({ code: UserErrors.NOT_FOUND.code });
  });

  it('refuses with USER_005 a caller who may not change the account, and writes nothing', async () => {
    vi.mocked(accountChange.assertMayChange).mockRejectedValue(
      new AppError(UserErrors.SUPERADMIN_PROTECTED),
    );

    await expect(
      service.execute(
        new UpdateUserCommand({ userId: 'user-uuid', actorId: 'admin-1', firstName: 'X' }),
      ),
    ).rejects.toMatchObject({ code: 'USER_005' });
    expect(accountChange.assertMayChange).toHaveBeenCalledWith('admin-1', 'user-uuid');
    expect(repo.edit).not.toHaveBeenCalled();
  });
});
