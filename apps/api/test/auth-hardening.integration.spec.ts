import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { DataSource } from 'typeorm';
import { runAllMigrations } from './run-migrations';

/**
 * Two things about Better Auth's own routes only the running API shows:
 *
 * - its rate limit, the only one in front of `/api/auth/*`, keys on the
 *   address `TRUST_PROXY` trusts (`auth-client-ip.util.ts`). It used to key on
 *   `X-Forwarded-For` as the client sent it, so a new header per request
 *   opened a new bucket and password guesses were unlimited;
 * - an `admin` cannot promote itself to `superadmin` (`admin-roles.util.ts`).
 */
describe('Better Auth routes (integration)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let dataSource: DataSource;
  let pgContainer: StartedTestContainer;
  let redisContainer: StartedTestContainer;

  beforeAll(async () => {
    [pgContainer, redisContainer] = await Promise.all([
      new GenericContainer('postgres:18-alpine')
        .withEnvironment({ POSTGRES_USER: 'test', POSTGRES_PASSWORD: 'test', POSTGRES_DB: 'test' })
        .withExposedPorts(5432)
        .withWaitStrategy(Wait.forLogMessage(/database system is ready to accept connections/, 2))
        .start(),
      new GenericContainer('redis:8-alpine').withExposedPorts(6379).start(),
    ]);

    process.env.NODE_ENV = 'test';
    process.env.DB_HOST = pgContainer.getHost();
    process.env.DB_PORT = pgContainer.getMappedPort(5432).toString();
    process.env.DB_USERNAME = 'test';
    process.env.DB_PASSWORD = 'test';
    process.env.DB_DATABASE = 'test';
    process.env.REDIS_HOST = redisContainer.getHost();
    process.env.REDIS_PORT = redisContainer.getMappedPort(6379).toString();
    process.env.BETTER_AUTH_SECRET = 'integration-test-secret';
    // Off under NODE_ENV=test unless asked for; read when Better Auth's
    // configuration is imported, so set before the import below.
    process.env.AUTH_RATE_LIMIT_ENABLED = 'true';
    // No proxy in front, as here: the bucket is the socket's address.
    process.env.TRUST_PROXY = '0';

    await runAllMigrations();

    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ bodyParser: false });
    app.setGlobalPrefix('api');
    await app.listen(0);
    baseUrl = (await app.getUrl()).replace('[::1]', '127.0.0.1');
    dataSource = app.get(DataSource);
  }, 180000);

  afterAll(async () => {
    await app?.close();
    const { emailQueue } = await import('../src/auth/infrastructure/email-queue.util');
    await emailQueue.close().catch(() => {});
    await Promise.all([pgContainer?.stop(), redisContainer?.stop()]);
  });

  const password = 'Integration-test-password-1';

  async function signUp(prefix: string): Promise<{ id: string; email: string }> {
    const email = `${prefix}-${randomUUID()}@example.com`;
    const response = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email,
        password,
        name: 'Some One',
        firstName: 'Some',
        lastName: 'One',
      }),
    });
    expect(response.ok).toBe(true);
    const { user } = (await response.json()) as { user: { id: string } };
    return { id: user.id, email };
  }

  /** A fresh session, so the platform role the admin plugin checks is read after the update. */
  async function signedInWithRole(role: string): Promise<{ id: string; token: string }> {
    const account = await signUp(role);
    await dataSource.query(`UPDATE "user" SET "role" = $1 WHERE "id" = $2`, [role, account.id]);
    const response = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: account.email, password }),
    });
    expect(response.ok).toBe(true);
    return { id: account.id, token: response.headers.get('set-auth-token') ?? '' };
  }

  describe('the rate limit', () => {
    const signInFrom = (forwardedFor: string) =>
      fetch(`${baseUrl}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': forwardedFor },
        body: JSON.stringify({ email: 'nobody@example.com', password: 'not-the-password-1' }),
      });

    it('with TRUST_PROXY=0, counts two sign-ins with different X-Forwarded-For in one bucket', async () => {
      await dataSource.query(`DELETE FROM "rateLimit" WHERE "key" LIKE '%|/sign-in/email'`);

      await signInFrom('203.0.113.1');
      await signInFrom('203.0.113.2');

      const buckets: { key: string; count: number }[] = await dataSource.query(
        `SELECT "key", "count" FROM "rateLimit" WHERE "key" LIKE '%|/sign-in/email'`,
      );
      expect(buckets).toHaveLength(1);
      expect(buckets[0].key).not.toContain('203.0.113.');
      expect(Number(buckets[0].count)).toBe(2);
    });
  });

  describe('the admin plugin’s platform roles', () => {
    const setRole = (token: string, userId: string, role: string) =>
      fetch(`${baseUrl}/api/auth/admin/set-role`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ userId, role }),
      });
    const roleOf = async (userId: string) =>
      (await dataSource.query(`SELECT "role" FROM "user" WHERE "id" = $1`, [userId]))[0].role;

    // Regression: Better Auth's built-in `admin` holds `set-role`, so an admin
    // could make itself `superadmin` and take `impersonate-admins` with it.
    it('refuse an admin promoting itself to superadmin', async () => {
      const admin = await signedInWithRole('admin');

      expect((await setRole(admin.token, admin.id, 'superadmin')).status).toBe(403);
      expect(await roleOf(admin.id)).toBe('admin');
    });

    it('leave setting a role to a superadmin', async () => {
      const superadmin = await signedInWithRole('superadmin');
      const target = await signUp('promoted');

      expect((await setRole(superadmin.token, target.id, 'admin')).status).toBe(200);
      expect(await roleOf(target.id)).toBe('admin');
    });
  });
});
