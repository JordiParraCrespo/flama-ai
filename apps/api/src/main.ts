import '@flama/env/load';
import type { ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import { ProblemDetailsDto, QuietBootLogger, SanitizePipe } from '@flama/backend-core';
import { VersioningType } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { Logger } from 'nestjs-pino';
import { cleanupOpenApiDoc, ZodValidationPipe } from 'nestjs-zod';
import { AppModule } from './app.module';
import {
  exitWhenShutdownStalls,
  SHUTDOWN_SIGNALS,
} from './health/infrastructure/shutdown-deadline.util';

export function createSwaggerConfig() {
  return new DocumentBuilder()
    .setTitle('Flama API')
    .setDescription('Flama REST API documentation')
    .setVersion('0.1.0')
    .addBearerAuth()
    .build();
}

export function createSwaggerDocument(
  app: ReturnType<typeof NestFactory.create> extends Promise<infer T> ? T : never,
) {
  // nestjs-zod emits each Zod DTO as a placeholder the cleanup turns into its
  // JSON Schema.
  return cleanupOpenApiDoc(
    SwaggerModule.createDocument(app, createSwaggerConfig(), {
      operationIdFactory: (_controller, method) => method,
      // Every error response references this schema (RFC 7807), so it must be in
      // the document even if a route documents its failures loosely.
      extraModels: [ProblemDetailsDto],
    }),
  );
}

async function bootstrap() {
  // `bodyParser: false` is required by `@thallesp/nestjs-better-auth` so that
  // Better Auth can read the raw request body. The module re-registers the
  // JSON / urlencoded parsers for the rest of the controllers.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
    bodyParser: false,
    // What `HttpDrainAdapter` does not wait for on a stop is cut, or an open
    // event stream would hold the stop for ever.
    forceCloseConnections: true,
  });
  const configService = app.get(ConfigService);
  const logger = app.get(Logger);

  app.useLogger(new QuietBootLogger(logger));

  // Exits rather than signalling itself again: as a container's first process
  // it has no default handler to end it.
  app.enableShutdownHooks(SHUTDOWN_SIGNALS, { useProcessExit: true });
  exitWhenShutdownStalls((deadlineMs) =>
    logger.warn({ message: 'Shutdown did not finish in time; exiting', deadlineMs }),
  );

  // Trust the configured number of reverse-proxy hops so `req.ip` is the real
  // client (the throttler keys on it, and API-token IP allowlists and audit
  // logs record it). 0 means no proxy — leave `trust proxy` off so a direct
  // client cannot spoof `X-Forwarded-For`.
  const trustProxy = configService.get<number>('app.trustProxy') ?? 0;
  if (trustProxy > 0) app.set('trust proxy', trustProxy);

  app.use(helmet());
  app.enableCors({
    origin: [
      configService.getOrThrow<string>('app.frontendUrl'),
      // flama:plugins cors-origins
    ],
    credentials: true,
  });

  // Serve locally-stored avatars over HTTP. The `local` storage backend writes
  // an avatar to `<uploadDir>/<key>` and hands the client an absolute
  // `<publicUrl>/uploads/<key>` pointing back here (see `LocalStorageService`),
  // so the browser loads it from the API regardless of where the SPA is hosted —
  // the documented Tier-1 serves the web app from a different origin. Mount it
  // outside the `api` global prefix to match that URL. A driver that hands back
  // absolute URLs of its own needs no route, so this is gated on the local
  // provider.
  //
  // **Only the `avatars/` subtree is mounted, never the upload root.** This
  // route has no guard — that is deliberate for avatars, which are public by
  // nature and loaded cross-origin by an `<img>` tag. Anything else written to
  // the upload directory must be public by nature too before it is added here,
  // or it needs a guarded route of its own.
  if ((configService.get<string>('storage.provider') ?? 'local') === 'local') {
    const uploadDir = resolve(configService.get<string>('storage.uploadDir') ?? './uploads');
    app.useStaticAssets(resolve(uploadDir, 'avatars'), {
      prefix: '/uploads/avatars',
      // These files are public and loaded cross-origin by the SPA, so relax
      // helmet's default same-origin CORP for them — otherwise the browser
      // blocks the `<img>` and the avatar silently falls back to initials.
      setHeaders: (res: ServerResponse) => {
        res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      },
    });
  }

  app.setGlobalPrefix('api');
  app.enableVersioning({ type: VersioningType.URI, defaultVersion: '1' });
  app.useGlobalPipes(new SanitizePipe(), new ZodValidationPipe());

  // Swagger UI maps the entire API surface; don't serve it in production, where
  // it is only an aid to an attacker. The OpenAPI JSON for the generated client
  // is emitted at build time by `generate-openapi.ts`, not from this route.
  if (configService.get<string>('app.nodeEnv') !== 'production') {
    const document = createSwaggerDocument(app);
    SwaggerModule.setup('api/docs', app, document);
  }

  const port = configService.get('app.port');
  await app.listen(port);
}

bootstrap();
