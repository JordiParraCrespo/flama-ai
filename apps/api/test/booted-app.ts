import { randomUUID } from 'node:crypto';
import { SanitizePipe } from '@flama/backend-core';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ZodValidationPipe } from 'nestjs-zod';
import { GenericContainer, type StartedTestContainer, Wait } from 'testcontainers';
import { DataSource } from 'typeorm';
import { runAllMigrations } from './run-migrations';

/** The whole API, listening on a free port over its own Postgres and Redis. */
export interface BootedApp {
  app: INestApplication;
  baseUrl: string;
  dataSource: DataSource;
  /** Close the app, Better Auth's email queue and both containers. */
  stop(): Promise<void>;
}

/**
 * Boot `AppModule` the way `main.ts` serves it (`/api` prefix, URI
 * versioning, the global sanitize and Zod pipes), over a migrated Postgres
 * and a Redis in containers.
 *
 * `env` is set before `AppModule` is imported: Better Auth reads its
 * configuration (`AUTH_RATE_LIMIT_ENABLED`, `TRUST_PROXY`, the database) at
 * module load, so a spec that needs another value boots in its own file.
 */
export async function bootApp(env: Record<string, string> = {}): Promise<BootedApp> {
  const [pg, redis]: StartedTestContainer[] = await Promise.all([
    new GenericContainer('postgres:18-alpine')
      .withEnvironment({ POSTGRES_USER: 'test', POSTGRES_PASSWORD: 'test', POSTGRES_DB: 'test' })
      .withExposedPorts(5432)
      .withWaitStrategy(Wait.forLogMessage(/database system is ready to accept connections/, 2))
      .start(),
    new GenericContainer('redis:8-alpine').withExposedPorts(6379).start(),
  ]);

  Object.assign(process.env, {
    NODE_ENV: 'test',
    DB_HOST: pg.getHost(),
    DB_PORT: pg.getMappedPort(5432).toString(),
    DB_USERNAME: 'test',
    DB_PASSWORD: 'test',
    DB_DATABASE: 'test',
    REDIS_HOST: redis.getHost(),
    REDIS_PORT: redis.getMappedPort(6379).toString(),
    BETTER_AUTH_SECRET: 'integration-test-secret',
    ...env,
  });

  await runAllMigrations();

  const { AppModule } = await import('../src/app.module');
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = moduleRef.createNestApplication({ bodyParser: false });
  const { VersioningType } = await import('@nestjs/common');
  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  // As `main.ts` does: without the Zod pipe a body reaches the handler
  // unparsed, with none of its schema's defaults applied.
  app.useGlobalPipes(new SanitizePipe(), new ZodValidationPipe());
  await app.listen(0);

  return {
    app,
    baseUrl: (await app.getUrl()).replace('[::1]', '127.0.0.1'),
    dataSource: app.get(DataSource),
    async stop() {
      await app.close();
      // Better Auth's email queue is a module singleton outside the DI
      // container, so `app.close()` does not reach it.
      const { emailQueue } = await import('../src/auth/infrastructure/email-queue.util');
      await emailQueue.close().catch(() => {});
      await Promise.all([pg.stop(), redis.stop()]);
    },
  };
}

/** A new account through Better Auth's sign-up, with its bearer session token. */
export async function signUp(
  baseUrl: string,
  prefix: string,
  password = 'Integration-test-password-1',
): Promise<{ id: string; email: string; token: string }> {
  const email = `${prefix}-${randomUUID()}@example.com`;
  const response = await fetch(`${baseUrl}/api/auth/sign-up/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password, name: 'Some One', firstName: 'Some', lastName: 'One' }),
  });
  if (!response.ok) throw new Error(`sign-up failed: ${response.status}`);
  const { user } = (await response.json()) as { user: { id: string } };
  return { id: user.id, email, token: response.headers.get('set-auth-token') ?? '' };
}
