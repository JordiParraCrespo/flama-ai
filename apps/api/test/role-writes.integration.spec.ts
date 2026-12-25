import { randomUUID } from 'node:crypto';
import { OutboxService } from '@flama/backend-ddd';
import type { PermissionDefinition } from '@flama/shared';
import type { DataSource } from 'typeorm';
import type { RoleGrantPolicy } from '../src/roles/application/role-grant.policy';
import { CreateRoleCommand } from '../src/roles/commands/create-role/create-role.command';
import { CreateRoleCommandHandler } from '../src/roles/commands/create-role/create-role.command-handler';
import { DeleteRoleCommand } from '../src/roles/commands/delete-role/delete-role.command';
import { DeleteRoleCommandHandler } from '../src/roles/commands/delete-role/delete-role.command-handler';
import { UpdateRoleCommand } from '../src/roles/commands/update-role/update-role.command';
import { UpdateRoleCommandHandler } from '../src/roles/commands/update-role/update-role.command-handler';
import { UpdateRolePermissionsCommand } from '../src/roles/commands/update-role-permissions/update-role-permissions.command';
import { UpdateRolePermissionsCommandHandler } from '../src/roles/commands/update-role-permissions/update-role-permissions.command-handler';
import { RoleOrmEntity } from '../src/roles/database/role.orm-entity';
import { RoleRepository } from '../src/roles/database/role.repository';
import { UserRoleOrmEntity } from '../src/roles/database/user-role.orm-entity';
import { UserRoleRepository } from '../src/roles/database/user-role.repository';
import { RoleMapper } from '../src/roles/roles.mapper';
import { InterleavedWrites } from './interleaved-writes';

/**
 * The commands that write a role, and the repository that assigns them, on the
 * migrated schema with another write landing between a read and the write
 * decided on it. A description saved with the permissions its stale copy held
 * would hand back what was just revoked. Who may make each edit is
 * `role-grant.policy.spec.ts`; here everyone may.
 */
describe('role writes that race (integration)', () => {
  const ROLE_READ = /FROM "role"/;
  const ASSIGNMENTS_DELETED = /DELETE FROM "user_role"/;
  const READ_ARTICLES: PermissionDefinition = { action: 'read', subject: 'Article' };
  const DELETE_ARTICLES: PermissionDefinition = { action: 'delete', subject: 'Article' };
  const MANAGE_ALL: PermissionDefinition = { action: 'manage', subject: 'all' };

  let writes: InterleavedWrites;
  let organizationId: string;
  let roleId: string;

  beforeAll(async () => {
    writes = await InterleavedWrites.open([RoleOrmEntity, UserRoleOrmEntity]);
  }, 180000);

  afterAll(async () => {
    await writes?.close();
  });

  beforeEach(async () => {
    organizationId = randomUUID();
    await writes.rival.query(
      `INSERT INTO "organization" ("id", "name", "slug") VALUES ($1, 'Acme', $2)`,
      [organizationId, `acme-${organizationId}`],
    );
    roleId = await seedRole({ permissions: [READ_ARTICLES, DELETE_ARTICLES] });
  });

  async function seedRole(role: {
    permissions: PermissionDefinition[];
    isSystem?: boolean;
  }): Promise<string> {
    const id = randomUUID();
    await writes.rival.query(
      `INSERT INTO "role" ("id", "name", "description", "organizationId", "isSystem", "permissions")
       VALUES ($1, $2, 'Reviews', $3, $4, $5)`,
      [
        id,
        `reviewer-${id}`,
        role.isSystem ? null : organizationId,
        role.isSystem ?? false,
        JSON.stringify(role.permissions),
      ],
    );
    return id;
  }

  function commandsOn(on: DataSource) {
    const roles = new RoleRepository(
      on.getRepository(RoleOrmEntity),
      on,
      new RoleMapper(),
      new OutboxService(on),
    );
    const everyone = {
      assertGrantable: async () => undefined,
      assertCanModify: async () => undefined,
      assertCanCreateGlobal: async () => undefined,
    } satisfies Partial<RoleGrantPolicy> as unknown as RoleGrantPolicy;
    return {
      create: (name: string, activeOrganizationId: string | null) =>
        new CreateRoleCommandHandler(roles, everyone).execute(
          new CreateRoleCommand({ name, activeOrganizationId, permissions: [READ_ARTICLES] }),
        ),
      describe: (description: string) =>
        new UpdateRoleCommandHandler(roles, everyone).execute(
          new UpdateRoleCommand({ roleId, description }),
        ),
      setPermissions: (permissions: PermissionDefinition[]) =>
        new UpdateRolePermissionsCommandHandler(roles, everyone).execute(
          new UpdateRolePermissionsCommand({ roleId, permissions }),
        ),
      remove: () =>
        new DeleteRoleCommandHandler(roles, everyone).execute(new DeleteRoleCommand({ roleId })),
    };
  }

  const subject = () => commandsOn(writes.subject);
  const rival = () => commandsOn(writes.rival);

  const row = async (): Promise<Record<string, unknown> | undefined> =>
    (await writes.rival.query(`SELECT * FROM "role" WHERE "id" = $1`, [roleId]))[0];

  const deletionsAnnounced = async (): Promise<number> => {
    const [{ count }] = await writes.rival.query(
      `SELECT count(*)::int AS "count" FROM "outbox_message"
        WHERE "aggregateId" = $1 AND "eventName" = 'RoleDeletedDomainEvent'`,
      [roleId],
    );
    return count;
  };

  // After the read that finds the role, and after the one its write is decided on.
  describe.each([0, 1])('with the other edit after %i more read(s)', (skip) => {
    it('a new description does not restore a permission removed meanwhile', async () => {
      await writes.during(() => subject().describe('Reviews articles'), {
        after: ROLE_READ,
        skip,
        write: () => rival().setPermissions([READ_ARTICLES]),
      });

      expect(await row()).toMatchObject({
        description: 'Reviews articles',
        permissions: [READ_ARTICLES],
      });
    });

    it('new permissions do not restore the description they were read with', async () => {
      await writes.during(() => subject().setPermissions([READ_ARTICLES]), {
        after: ROLE_READ,
        skip,
        write: () => rival().describe('Reviews articles'),
      });

      expect(await row()).toMatchObject({
        description: 'Reviews articles',
        permissions: [READ_ARTICLES],
      });
    });
  });

  it('does not bring back a role deleted meanwhile', async () => {
    const edit = writes.during(() => subject().describe('Back again'), {
      after: ROLE_READ,
      write: () => rival().remove(),
    });

    await expect(edit).rejects.toMatchObject({ code: 'ROLE_001' });
    expect(await row()).toBeUndefined();
  });

  it('announces one deletion when two race', async () => {
    await writes.during(() => subject().remove(), {
      after: ROLE_READ,
      write: () => rival().remove(),
    });

    expect(await row()).toBeUndefined();
    expect(await deletionsAnnounced()).toBe(1);
  });

  it('judges the admin lockout on the role as it is, not as it was read', async () => {
    roleId = await seedRole({ isSystem: true, permissions: [READ_ARTICLES] });

    const edit = writes.during(() => subject().setPermissions([DELETE_ARTICLES]), {
      after: ROLE_READ,
      write: () => rival().setPermissions([MANAGE_ALL]),
    });

    await expect(edit).rejects.toMatchObject({ code: 'ROLE_004' });
    expect(await row()).toMatchObject({ permissions: [MANAGE_ALL] });
  });

  it.each([
    { where: 'in an organization', scope: () => organizationId },
    { where: 'among the global roles', scope: () => null },
  ])('refuses a name another create takes meanwhile $where', async ({ scope }) => {
    const name = `auditor-${randomUUID()}`;

    // Past the name check, so only the unique index can refuse the second role.
    const create = writes.during(() => subject().create(name, scope()), {
      after: ROLE_READ,
      write: () => rival().create(name, scope()),
    });

    await expect(create).rejects.toMatchObject({ code: 'ROLE_002' });
    await expect(
      writes.rival.query(`SELECT "organizationId" FROM "role" WHERE "name" = $1`, [name]),
    ).resolves.toEqual([{ organizationId: scope() }]);
  });

  describe.each([
    { where: 'in an organization', scope: () => organizationId },
    { where: 'globally', scope: () => null },
  ])('two replacements of a person’s roles at once, $where', ({ scope }) => {
    let userId: string;
    let otherRoleId: string;

    beforeEach(async () => {
      userId = randomUUID();
      await writes.rival.query(
        `INSERT INTO "user" ("id", "name", "email", "firstName", "lastName")
         VALUES ($1, 'Ada', $2, 'Ada', 'L')`,
        [userId, `${userId}@example.com`],
      );
      otherRoleId = await seedRole({ permissions: [READ_ARTICLES] });
    });

    const assignmentsOn = (on: DataSource) =>
      new UserRoleRepository(
        on.getRepository(UserRoleOrmEntity),
        on.getRepository(RoleOrmEntity),
        new RoleMapper(),
      );

    const held = async (): Promise<string[]> => {
      const rows: { roleId: string }[] = await writes.rival.query(
        `SELECT "roleId" FROM "user_role"
          WHERE "userId" = $1 AND "organizationId" IS NOT DISTINCT FROM $2`,
        [userId, scope()],
      );
      return rows.map((assignment) => assignment.roleId);
    };

    it('leave the later one’s roles, not both sets', async () => {
      await writes.during(
        () => assignmentsOn(writes.subject).setRolesForUser(userId, [roleId], scope()),
        {
          after: ASSIGNMENTS_DELETED,
          write: () => assignmentsOn(writes.rival).setRolesForUser(userId, [otherRoleId], scope()),
        },
      );

      expect(await held()).toEqual([otherRoleId]);
    });

    it('may name the same role', async () => {
      await writes.during(
        () => assignmentsOn(writes.subject).setRolesForUser(userId, [roleId], scope()),
        {
          after: ASSIGNMENTS_DELETED,
          write: () => assignmentsOn(writes.rival).setRolesForUser(userId, [roleId], scope()),
        },
      );

      expect(await held()).toEqual([roleId]);
    });
  });
});
