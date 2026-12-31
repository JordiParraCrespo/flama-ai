import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { GUARD_FORBIDDEN } from '@flama/backend-core';
import type { OpenAPIObject } from '@nestjs/swagger';
import { describe, expect, it } from 'vitest';
import { withGuardRefusals } from '../openapi-document';

type Described = Record<string, { description: string } | undefined>;

/**
 * A route's own 403 replaces its controller's in Swagger, and the guards' codes
 * went with it: a client was told of `ROLE_003` and not of `AUTH_002`, which it
 * meets far more often.
 */
describe('withGuardRefusals', () => {
  const described = (responses: Record<string, string>) => {
    const document = {
      paths: {
        '/w': {
          get: {
            responses: Object.fromEntries(
              Object.entries(responses).map(([status, description]) => [status, { description }]),
            ),
          },
        },
      },
    } as unknown as OpenAPIObject;
    const { get } = withGuardRefusals(document).paths['/w'];
    return (get?.responses as Described | undefined)?.[403]?.description;
  };

  it('puts the guards’ refusal beside a 403 of the route’s own, once', () => {
    const both = described({ 401: 'AUTH_001 — No credential', 403: 'WIDGET_004 — Not yours' });

    expect(both).toBe(`WIDGET_004 — Not yours\n\n${GUARD_FORBIDDEN}`);
    expect(described({ 401: 'AUTH_001 — No credential', 403: both ?? '' })).toBe(both);
  });

  it('leaves a route with no guard as it is', () => {
    expect(described({ 401: 'WIDGET_009 — Sign in to open it', 403: 'Not shared' })).toBe(
      'Not shared',
    );
    expect(described({ 200: 'Fine' })).toBeUndefined();
  });

  it('holds for every guarded route of the committed document', () => {
    const { paths } = JSON.parse(readFileSync(join(__dirname, '../../openapi.json'), 'utf8')) as {
      paths: Record<string, Record<string, { responses: Described }>>;
    };
    const guarded = Object.entries(paths)
      .flatMap(([path, methods]) =>
        Object.entries(methods).map(([method, { responses }]) => ({
          route: `${method.toUpperCase()} ${path}`,
          responses,
        })),
      )
      .filter(({ responses }) => responses[401]?.description.includes('AUTH_001'));
    const without = guarded.filter(
      ({ responses }) => !responses[403]?.description.includes(GUARD_FORBIDDEN),
    );

    expect(guarded.length).toBeGreaterThan(10);
    expect(without.map(({ route }) => route)).toEqual([]);
  });
});
