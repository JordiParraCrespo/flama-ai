import { None, Some } from 'oxide.ts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RoleGrantPolicy } from '../../../application/role-grant.policy';
import type { RoleRepositoryPort } from '../../../database/role.repository.port';
import { RoleEntity } from '../../../domain/role.entity';
import { RoleErrors } from '../../../domain/role.errors';
import { Permission } from '../../../domain/value-objects/permission.value-object';
import { UpdateRolePermissionsCommand } from '../update-role-permissions.command';
import { UpdateRolePermissionsCommandHandler } from '../update-role-permissions.command-handler';

const MANAGE_ALL = { action: 'manage', subject: 'all' } as const;

function makeRole({
  isSystem = false,
  permissions = [],
}: {
  isSystem?: boolean;
  permissions?: Permission[];
} = {}): RoleEntity {
  return RoleEntity.create({
    id: 'role-1',
    props: {
      name: 'admin',
      description: null,
      isSystem,
      organizationId: null,
      permissions,
    },
  });
}

describe('UpdateRolePermissionsCommandHandler', () => {
  let service: UpdateRolePermissionsCommandHandler;
  let repo: Pick<RoleRepositoryPort, 'findOneById' | 'edit'>;

  beforeEach(() => {
    repo = {
      findOneById: vi.fn().mockResolvedValue(Some(makeRole())),
      // Applies the change to the role the lookup answers, as the repository
      // does to the row it holds.
      edit: vi.fn(async (id, change) => {
        const found = await repo.findOneById(id);
        if (found.isSome()) change(found.unwrap());
        return found;
      }),
    };
    service = new UpdateRolePermissionsCommandHandler(
      repo as RoleRepositoryPort,
      {
        assertGrantable: vi.fn().mockResolvedValue(undefined),
        assertCanModify: vi.fn().mockResolvedValue(undefined),
      } as unknown as RoleGrantPolicy,
    );
  });

  it('replaces the permission set on a custom role and returns its id', async () => {
    const role = makeRole();
    vi.mocked(repo.findOneById).mockResolvedValue(Some(role));

    const id = await service.execute(
      new UpdateRolePermissionsCommand({
        roleId: 'role-1',
        permissions: [
          { action: 'read', subject: 'Article' },
          { action: 'update', subject: 'Article' },
        ],
      }),
    );

    expect(id).toBe('role-1');
    expect(role.permissions).toHaveLength(2);
    expect(repo.edit).toHaveBeenCalledWith('role-1', expect.any(Function));
  });

  it('throws NOT_FOUND when the role does not exist', async () => {
    vi.mocked(repo.findOneById).mockResolvedValue(None);

    await expect(
      service.execute(
        new UpdateRolePermissionsCommand({
          roleId: 'missing',
          permissions: [],
        }),
      ),
    ).rejects.toMatchObject({ code: RoleErrors.NOT_FOUND.code });
    expect(repo.edit).not.toHaveBeenCalled();
  });

  it('throws ADMIN_LOCKOUT when stripping "manage all" from a full-access system role', async () => {
    const adminRole = makeRole({
      isSystem: true,
      permissions: [Permission.fromDefinition(MANAGE_ALL)],
    });
    vi.mocked(repo.findOneById).mockResolvedValue(Some(adminRole));

    await expect(
      service.execute(
        new UpdateRolePermissionsCommand({
          roleId: 'role-1',
          permissions: [{ action: 'read', subject: 'Article' }],
        }),
      ),
    ).rejects.toMatchObject({ code: RoleErrors.ADMIN_LOCKOUT.code });
    expect(adminRole.hasFullAccess()).toBe(true);
  });

  it('keeps a full-access system role editable while "manage all" is retained', async () => {
    const adminRole = makeRole({
      isSystem: true,
      permissions: [Permission.fromDefinition(MANAGE_ALL)],
    });
    vi.mocked(repo.findOneById).mockResolvedValue(Some(adminRole));

    await service.execute(
      new UpdateRolePermissionsCommand({
        roleId: 'role-1',
        permissions: [MANAGE_ALL, { action: 'read', subject: 'Article' }],
      }),
    );

    expect(adminRole.permissions).toHaveLength(2);
    expect(repo.edit).toHaveBeenCalledTimes(1);
  });

  it('lets a non-system role drop "manage all" without triggering the lockout guard', async () => {
    const customRole = makeRole({
      isSystem: false,
      permissions: [Permission.fromDefinition(MANAGE_ALL)],
    });
    vi.mocked(repo.findOneById).mockResolvedValue(Some(customRole));

    await service.execute(
      new UpdateRolePermissionsCommand({
        roleId: 'role-1',
        permissions: [{ action: 'read', subject: 'Article' }],
      }),
    );

    expect(customRole.hasFullAccess()).toBe(false);
    expect(repo.edit).toHaveBeenCalledTimes(1);
  });
});
