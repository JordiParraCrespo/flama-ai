import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { DataSource } from 'typeorm';
import { runAllMigrations } from './run-migrations';

/**
 * Better Auth's own organization write routes, through the running API: closed
 * to clients (`closed-auth-paths.util.ts`), because each changes the roster
 * without the application role that goes with it — a member removed or
 * demoted there kept their `owner` role. The reads stay open, and the façade,
 * whose gateways call the same endpoints through `auth.api.*`, keeps working.
 * That the list is complete is `src/auth/__tests__/closed-auth-paths.spec.ts`.
 */
describe('Better Auth’s organization routes (integration)', () => {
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

    await runAllMigrations();

    const { AppModule } = await import('../src/app.module');
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication({ bodyParser: false });
    const { VersioningType } = await import('@nestjs/common');
    app.setGlobalPrefix('api');
    app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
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

  const json = (token: string) => ({
    accept: 'application/json',
    'content-type': 'application/json',
    authorization: `Bearer ${token}`,
  });

  /** A new account owning an organization it created through the façade. */
  async function owner(): Promise<{ id: string; email: string; token: string; orgId: string }> {
    const email = `owner-${randomUUID()}@example.com`;
    const signUp = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email,
        password: 'Integration-test-password-1',
        name: 'Some One',
        firstName: 'Some',
        lastName: 'One',
      }),
    });
    expect(signUp.ok).toBe(true);
    const token = signUp.headers.get('set-auth-token') ?? '';
    const { user } = (await signUp.json()) as { user: { id: string } };

    const created = await fetch(`${baseUrl}/api/v1/organizations`, {
      method: 'POST',
      headers: json(token),
      body: JSON.stringify({ name: 'Acme', slug: `acme-${randomUUID().slice(0, 8)}` }),
    });
    expect(created.status).toBe(201);
    const [{ organizationId }] = await dataSource.query(
      `SELECT "organizationId" FROM "member" WHERE "userId" = $1`,
      [user.id],
    );
    return { id: user.id, email, token, orgId: organizationId };
  }

  it('answer 404 to a client for every write of the roster, invitations or workspaces', async () => {
    const { CLOSED_ORGANIZATION_PATHS } = await import(
      '../src/auth/infrastructure/closed-auth-paths.util'
    );
    const caller = await owner();

    expect(CLOSED_ORGANIZATION_PATHS).toContain('/organization/remove-member');
    for (const path of CLOSED_ORGANIZATION_PATHS) {
      const response = await fetch(`${baseUrl}/api/auth${path}`, {
        method: 'POST',
        headers: json(caller.token),
        body: JSON.stringify({
          organizationId: caller.orgId,
          memberIdOrEmail: caller.email,
          role: 'member',
        }),
      });
      expect({ path, status: response.status }).toEqual({ path, status: 404 });
    }

    // Nothing was written: still the one owner of their organization.
    const members = await dataSource.query(
      `SELECT "userId", "role" FROM "member" WHERE "organizationId" = $1`,
      [caller.orgId],
    );
    expect(members).toEqual([{ userId: caller.id, role: 'owner' }]);
  });

  it('keep the reads open', async () => {
    const caller = await owner();

    const response = await fetch(`${baseUrl}/api/auth/organization/list`, {
      headers: json(caller.token),
    });

    expect(response.status).toBe(200);
    expect((await response.json()) as unknown[]).toHaveLength(1);
  });

  // `disabledPaths` is checked by Better Auth's router alone; the façade's
  // gateways call `auth.api.*`, which must keep working.
  it('still serve the façade, which calls them on the server', async () => {
    const caller = await owner();

    const response = await fetch(`${baseUrl}/api/v1/organizations/${caller.orgId}/invitations`, {
      method: 'POST',
      headers: json(caller.token),
      body: JSON.stringify({ email: `invitee-${randomUUID()}@example.com` }),
    });

    expect(response.status).toBe(201);
  });
});
