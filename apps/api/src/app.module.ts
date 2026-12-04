import { AuthzModule as AuthzKernelModule } from '@flama/backend-authz';
import { CacheModule } from '@flama/backend-cache';
import {
  AllExceptionsFilter,
  createAuthRouteLoggingMiddleware,
  LoggingModule,
  MetricsModule,
  RequestContextMiddleware,
} from '@flama/backend-core';
import { EmailModule } from '@flama/backend-email';
import { I18nModule } from '@flama/backend-i18n';
import { StorageModule } from '@flama/backend-storage';
// The JSON files directly, not the package root: that entry is a TypeScript
// source the API's CommonJS build cannot require at runtime.
import en from '@flama/translations/en/index.json';
import es from '@flama/translations/es/index.json';
import { BullModule } from '@nestjs/bullmq';
import { type MiddlewareConsumer, Module, type NestModule } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ThrottlerModule } from '@nestjs/throttler';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthModule as BetterAuthModule } from '@thallesp/nestjs-better-auth';
// flama:begin admin-api
// flama:end admin-api
// flama:begin api-tokens
// flama:end api-tokens
import { AuthModule } from './auth/auth.module';
import { ScopesGuard } from './auth/guards/scopes.guard';
import { withAuthClientIp } from './auth/infrastructure/auth-client-ip.util';
import { auth } from './auth/infrastructure/better-auth.config';
import { AuthzModule } from './authz/authz.module';
import { CacheMetricsModule } from './cache/cache.module';
import { CacheReadMetricsAdapter } from './cache/infrastructure/cache-metrics.adapter';
import { CapabilitiesModule } from './capabilities/capabilities.module';
import { configs } from './config';
import { resolveLogFile } from './config/app.config';
import { emailDrivers } from './config/email.config';
import { storageDrivers } from './config/storage.config';
import { TypeOrmQueryLogger } from './config/typeorm-query.logger';
import { HealthModule } from './health/health.module';
// flama:begin organizations
import { OrganizationsModule } from './organizations/organizations.module';
// flama:end organizations
import { OutboxModule } from './outbox/outbox.module';
import { ProfileModule } from './profile/profile.module';
import { QueueModule } from './queue/queue.module';
import { RolesModule } from './roles/roles.module';
import { CredentialThrottlerGuard } from './throttling/guards/credential-throttler.guard';
import { RedisThrottlerStorage } from './throttling/infrastructure/redis-throttler.adapter';
import { ThrottlingModule } from './throttling/throttling.module';
import { UsersModule } from './users/user.module';

/**
 * Where both loggers also write, resolved once. The Better Auth route logger
 * is built when this module is declared, before config is, so the request
 * logger reads the same value rather than its own copy through config.
 */
const logFile = resolveLogFile(process.env.LOG_FILE);
// flama:plugins api-module-imports

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: configs,
    }),
    // Request logging with hardened defaults (credential redaction, no
    // headers/query/bodies) plus the interceptor that attaches userId and
    // scopes to every request's log context. See `LoggingModule` in
    // `@flama/backend-core`.
    LoggingModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        pretty: configService.get('app.nodeEnv') !== 'production',
        // SQL query lines are emitted at debug; the opt-in is pointless if
        // the logger's threshold (info by default) swallows them.
        level: configService.get('database.logQueries') ? 'debug' : undefined,
        file: logFile,
        // The container's healthcheck and a load balancer call these every
        // few seconds; a failing one is still logged.
        quietPaths: ['/api/v1/health', '/api/v1/ready'],
      }),
    }),
    // The registry `/api/v1/metrics` renders; every module's metrics register
    // on it. Process metrics (heap, event loop lag, GC) come with it.
    MetricsModule.forRoot({ defaultLabels: { app: 'api' } }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => {
        // Under the test runner, skip migrations entirely: TypeORM would load
        // the .ts migration files through vitest's module system and crash.
        // Migrations are exercised separately against a real database.
        const isTest = configService.get('app.nodeEnv') === 'test';
        // Building the OpenAPI document only needs the module graph, not a
        // live database, so `pnpm generate:openapi` runs anywhere.
        const isSchemaOnly = process.env.OPENAPI_GENERATION === 'true';
        return {
          type: 'postgres',
          manualInitialization: isSchemaOnly,
          host: configService.get('database.host'),
          port: configService.get('database.port'),
          username: configService.get('database.username'),
          password: configService.get('database.password'),
          database: configService.get('database.database'),
          autoLoadEntities: true,
          // Schema is managed through versioned migrations, never auto-sync.
          synchronize: false,
          migrations: isTest ? [] : [`${__dirname}/migrations/*{.ts,.js}`],
          migrationsRun: !isTest,
          // Opt-in query logging (`DB_LOG_QUERIES=true`), off by default. The
          // custom logger drops bound parameters — they carry user data.
          ...(configService.get('database.logQueries')
            ? {
                logging: ['query', 'warn', 'error'] as const,
                logger: new TypeOrmQueryLogger(),
              }
            : {}),
        };
      },
    }),
    ThrottlerModule.forRootAsync({
      imports: [ThrottlingModule],
      inject: [RedisThrottlerStorage],
      useFactory: (storage: RedisThrottlerStorage) => ({
        throttlers: [{ ttl: 60000, limit: 100 }],
        // Integration tests drive many requests through the same pipeline in
        // seconds; rate limiting there measures nothing but the limit itself.
        skipIf: () => process.env.NODE_ENV === 'test',
        // Counters live in Redis so the limit is the limit, not the limit times
        // the replica count. See `RedisThrottlerStorage`.
        storage,
      }),
    }),
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (configService: ConfigService) => ({
        connection: {
          host: configService.get('redis.host'),
          port: configService.get('redis.port'),
          password: configService.get('redis.password'),
        },
      }),
    }),
    EventEmitterModule.forRoot(),
    CapabilitiesModule,
    EmailModule.register(emailDrivers),
    StorageModule.register(storageDrivers),
    // Every read is counted (`cache_reads_total`), for the hit rate.
    CacheModule.registerAsync({
      imports: [CacheMetricsModule],
      inject: [CacheReadMetricsAdapter],
      useFactory: (metrics: CacheReadMetricsAdapter) => ({ onRead: metrics.observe }),
    }),
    // `bodyParser.rawBody` attaches the raw request buffer to `req.rawBody`,
    // which a webhook controller needs to verify the sender's signature.
    //
    // `middleware` is what gets `/api/auth/*` into the request log: Better
    // Auth mounts its handler straight onto the HTTP adapter before Nest
    // binds consumer middleware, so the `nestjs-pino` logger never sees those
    // routes. The wrapper logs them with the same hardened defaults.
    BetterAuthModule.forRoot({
      auth,
      disableGlobalAuthGuard: true,
      bodyParser: { rawBody: true },
      // Its lines go to LOG_FILE too, so sign-ins reach Loki with the rest.
      // Wrapped so Better Auth's rate limit keys on the address `TRUST_PROXY`
      // trusts, never on a forwarded header as sent (`auth-client-ip.util.ts`).
      middleware: withAuthClientIp(
        createAuthRouteLoggingMiddleware({
          pretty: process.env.NODE_ENV !== 'production',
          file: logFile,
        }),
      ),
    }),
    OutboxModule,
    // Server-side translation. The bundles are the same JSON the web and
    // mobile apps load, so a string is written once and a translator edits one
    // file — and an email, which has no request to negotiate a language from,
    // renders from the recipient's stored preference instead.
    I18nModule.forRoot({
      bundles: { en, es },
      defaultLocale: 'en',
      defaultTimeZone: 'UTC',
    }),
    // The kernel's registry is global; feature modules contribute their
    // resource declarations via AuthzModule.forFeature().
    AuthzKernelModule.forRoot(),
    AuthModule,
    AuthzModule,
    // flama:begin api-tokens
    // flama:end api-tokens
    UsersModule,
    ProfileModule,
    RolesModule,
    // flama:begin admin-api
    // flama:end admin-api
    HealthModule,
    QueueModule,
    // flama:begin organizations
    OrganizationsModule,
    // flama:end organizations
    // flama:plugins api-modules
  ],
  providers: [
    // Keyed on the calling credential, not the source IP — see the guard.
    { provide: APP_GUARD, useClass: CredentialThrottlerGuard },
    // Registered globally so a route that forgets to declare its scope
    // requirements is closed to scoped credentials rather than open by
    // omission. Browser sessions pass straight through.
    { provide: APP_GUARD, useClass: ScopesGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule implements NestModule {
  // The correlation id is opened in middleware, ahead of the guards above: a
  // 401, 403 or 429 a guard throws carries the same id as the log line and
  // the `x-correlation-id` response header. See `RequestContextMiddleware`.
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestContextMiddleware).forRoutes('{*splat}');
  }
}
