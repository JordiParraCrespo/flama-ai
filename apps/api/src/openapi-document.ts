import { GUARD_FORBIDDEN, ProblemDetailsDto } from '@flama/backend-core';
import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, type OpenAPIObject, SwaggerModule } from '@nestjs/swagger';
import { cleanupOpenApiDoc } from 'nestjs-zod';
import { AuthErrors } from './auth/domain/auth.errors';

/**
 * The API's OpenAPI document, built one way for both readers: Swagger UI in
 * `main.ts` and `openapi.json`, which the client is generated from.
 */
export function createOpenApiDocument(app: INestApplication): OpenAPIObject {
  const config = new DocumentBuilder()
    .setTitle('Flama API')
    .setDescription('Flama REST API documentation')
    .setVersion('0.1.0')
    .addBearerAuth()
    .build();

  const document = SwaggerModule.createDocument(app, config, {
    operationIdFactory: (_controller, method) => method,
    // Every error response references this schema (RFC 7807), so it must be in
    // the document even if a route documents its failures loosely.
    extraModels: [ProblemDetailsDto],
  });
  // nestjs-zod emits each Zod DTO as a placeholder the cleanup turns into its
  // JSON Schema.
  return withGuardRefusals(cleanupOpenApiDoc(document));
}

/**
 * A 403 a route documents itself replaces the one its controller class gets
 * from `@ApiAuthProblemResponses`, so the guards' codes are put back beside it.
 * That decorator is also what writes the 401 with `AUTH_001`: a route open to
 * anyone may answer a 403 of its own, and has no guard to speak for.
 */
export function withGuardRefusals(document: OpenAPIObject): OpenAPIObject {
  for (const path of Object.values(document.paths)) {
    for (const operation of Object.values(path) as {
      responses?: Record<string, { description: string } | undefined>;
    }[]) {
      const { 401: unauthenticated, 403: forbidden } = operation.responses ?? {};
      const guarded = unauthenticated?.description.includes(AuthErrors.UNAUTHENTICATED.code);
      if (!guarded || !forbidden || forbidden.description.includes(GUARD_FORBIDDEN)) continue;
      forbidden.description = `${forbidden.description}\n\n${GUARD_FORBIDDEN}`;
    }
  }
  return document;
}
