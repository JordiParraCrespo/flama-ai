import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { type BootedApp, bootApp, signUp } from './booted-app';

/**
 * An `admin` acting on a superadmin, through every door the API has: Better
 * Auth's own `/api/auth/admin/*`, `/v1/users/{id}` and the roles both hold.
 * Regression: each asked what the caller may do and never to whom, so an
 * `admin` could set a superadmin's password, or read their session tokens, and
 * sign in with the rights that are kept from an `admin`.
 */
describe('A superadmin’s account (integration)', () => {
  /** Named by `BETTER_AUTH_ADMIN_USER_IDS`: a superadmin whatever its `role`. */
  const breakGlassId = randomUUID();
  const newPassword = 'Another-test-password-2';

  let booted: BootedApp;
  let baseUrl: string;
  let dataSource: DataSource;

  type Account = Awaited<ReturnType<typeof signUp>>;
  let admin: Account;
  let superadmin: Account;

  async function withRole(prefix: string, role: string): Promise<Account> {
    const account = await signUp(baseUrl, prefix);
    await dataSource.query(`UPDATE "user" SET "role" = $1 WHERE "id" = $2`, [role, account.id]);
    return account;
  }

  async function call(as: Account, method: string, path: string, body?: object) {
    const answer = await fetch(`${baseUrl}/api${path}`, {
      method,
      headers: {
        authorization: `Bearer ${as.token}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body && JSON.stringify(body),
    });
    const text = await answer.text();
    return {
      status: answer.status,
      body: (text ? JSON.parse(text) : {}) as { code?: string },
    };
  }

  const betterAuth = (as: Account, path: string, body: object) =>
    call(as, 'POST', `/auth/admin/${path}`, body);

  const stateOf = async (id: string) => ({
    user: await dataSource.query(
      `SELECT "name", "email", "role", "banned", "isActive" FROM "user" WHERE "id" = $1`,
      [id],
    ),
    roles: await dataSource.query(`SELECT "roleId" FROM "user_role" WHERE "userId" = $1`, [id]),
    account: await dataSource.query(`SELECT "password" FROM "account" WHERE "userId" = $1`, [id]),
    sessions: await dataSource.query(`SELECT "id" FROM "session" WHERE "userId" = $1`, [id]),
  });

  beforeAll(async () => {
    booted = await bootApp({ BETTER_AUTH_ADMIN_USER_IDS: breakGlassId });
    ({ baseUrl, dataSource } = booted);
    admin = await withRole('admin', 'admin');
    superadmin = await withRole('superadmin', 'user,superadmin');
  }, 180000);

  afterAll(() => booted?.stop());

  it('is refused to an admin on /v1/users, and does not change', async () => {
    const before = await stateOf(superadmin.id);
    const user = `/v1/users/${superadmin.id}`;
    const attempts: [string, string, object?][] = [
      ['PATCH', user, { firstName: 'Renamed' }],
      ['PUT', `${user}/roles`, { roleIds: [] }],
      ['DELETE', user],
    ];

    for (const [method, path, body] of attempts) {
      const answer = await call(admin, method, path, body);
      expect
        .soft({ method, path, status: answer.status, code: answer.body.code })
        .toEqual({ method, path, status: 403, code: 'USER_005' });
    }
    expect(await stateOf(superadmin.id)).toEqual(before);
  });

  it('is refused to an admin on every route of Better Auth’s that names it', async () => {
    const before = await stateOf(superadmin.id);
    const userId = superadmin.id;
    const attempts: [string, object][] = [
      ['set-user-password', { userId, newPassword }],
      // Its body is coerced to a string, so this names the same account.
      ['set-user-password', { userId: [userId.toUpperCase()], newPassword }],
      ['update-user', { userId, data: { name: 'Renamed' } }],
      ['update-user', { userId, data: { email: 'taken-over@example.com' } }],
      ['ban-user', { userId }],
      ['unban-user', { userId }],
      ['impersonate-user', { userId }],
      // Answers with the sessions' tokens, each of which signs in.
      ['list-user-sessions', { userId }],
      ['revoke-user-session', { sessionToken: superadmin.token.split('.')[0] }],
      ['revoke-user-sessions', { userId }],
      ['remove-user', { userId }],
    ];

    for (const [path, body] of attempts) {
      const answer = await betterAuth(admin, path, body);
      expect
        .soft({ path, status: answer.status, code: answer.body.code })
        .toEqual({ path, status: 403, code: 'SUPERADMIN_PROTECTED' });
    }
    expect(await stateOf(superadmin.id)).toEqual(before);
  });

  // Regression: Better Auth stores the id it is sent, so an `admin` could make
  // an account under one `BETTER_AUTH_ADMIN_USER_IDS` still names after its own
  // was deleted, and sign in as a break-glass superadmin.
  it('cannot be made again by an admin who chooses an account’s id', async () => {
    const person = await signUp(baseUrl, 'keeps-their-id');
    const create = (email: string, data: object) =>
      betterAuth(admin, 'create-user', {
        email,
        password: newPassword,
        name: 'Made Here',
        data: { firstName: 'Made', lastName: 'Here', ...data },
      });

    const refused = { status: 400, body: { code: 'ACCOUNT_ID_NOT_SETTABLE' } };
    expect.soft(await create('chosen-id@example.com', { id: breakGlassId })).toMatchObject(refused);
    expect
      .soft(
        await betterAuth(admin, 'update-user', { userId: person.id, data: { id: breakGlassId } }),
      )
      .toMatchObject(refused);
    expect(
      await dataSource.query(`SELECT "id" FROM "user" WHERE "id" = $1 OR "email" = $2`, [
        breakGlassId,
        'chosen-id@example.com',
      ]),
    ).toEqual([]);

    expect((await create('given-id@example.com', {})).status).toBe(200);
  });

  it('is a break-glass account’s too, whatever its role', async () => {
    await dataSource.query(
      `INSERT INTO "user" ("id", "name", "firstName", "lastName", "email", "role")
       VALUES ($1, 'Break Glass', 'Break', 'Glass', 'break-glass@example.com', 'user')`,
      [breakGlassId],
    );

    expect(
      await betterAuth(admin, 'set-user-password', { userId: breakGlassId, newPassword }),
    ).toMatchObject({ status: 403, body: { code: 'SUPERADMIN_PROTECTED' } });
    expect(await call(admin, 'DELETE', `/v1/users/${breakGlassId}`)).toMatchObject({
      status: 403,
      body: { code: 'USER_005' },
    });
  });

  it('keeps its rights whatever an admin writes into a role it holds', async () => {
    const deny = { action: 'manage', subject: 'all', inverted: true };
    const roles: { id: string; name: string; permissions: object[] }[] = await dataSource.query(
      `SELECT "id", "name", "permissions" FROM "role"
        WHERE "organizationId" IS NULL AND "name" IN ('superadmin', 'user')`,
    );
    const denyIn = (name: string) => {
      const role = roles.find((found) => found.name === name);
      return call(admin, 'PUT', `/v1/roles/${role?.id}/permissions`, {
        permissions: [...(role?.permissions ?? []), deny],
      });
    };

    try {
      expect.soft(await denyIn('superadmin')).toMatchObject({
        status: 403,
        body: { code: 'ROLE_009' },
      });
      // This one takes the API from everybody else, the admin included.
      expect((await denyIn('user')).status).toBe(200);
      expect((await call(admin, 'GET', '/v1/users')).status).toBe(403);

      expect((await call(superadmin, 'GET', '/v1/users')).status).toBe(200);
      const user = roles.find((found) => found.name === 'user');
      expect(
        (
          await call(superadmin, 'PUT', `/v1/roles/${user?.id}/permissions`, {
            permissions: user?.permissions,
          })
        ).status,
      ).toBe(200);
    } finally {
      for (const { id, permissions } of roles) {
        await dataSource.query(`UPDATE "role" SET "permissions" = $1::jsonb WHERE "id" = $2`, [
          JSON.stringify(permissions),
          id,
        ]);
      }
    }
  });

  it('can be changed by another superadmin, and an admin can still change others', async () => {
    const other = await withRole('second-superadmin', 'superadmin');
    const person = await signUp(baseUrl, 'person');

    for (const [as, target] of [
      [superadmin, other],
      [admin, person],
    ]) {
      const userId = target.id;
      const answers = [
        await betterAuth(as, 'set-user-password', { userId, newPassword }),
        await call(as, 'PATCH', `/v1/users/${userId}`, { firstName: 'Renamed' }),
        await call(as, 'DELETE', `/v1/users/${userId}`),
      ];
      expect(answers.map(({ status }) => status)).toEqual([200, 200, 200]);
    }
  });
});
