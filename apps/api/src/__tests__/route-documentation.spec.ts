import { globSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { HttpStatus } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { scanRoutes } from './route-scopes';

/**
 * What a route tells the people who call it, read from the committed
 * `openapi.json` (`pnpm check:openapi` holds that file to the code). Three
 * things go wrong without anything failing: a success status Nest does not
 * answer, no refusal on a route that takes an id, and no code for an error the
 * route's own use case raises.
 *
 * The last reads the slice's controller and handler, and the handler of every
 * other use case the controller sends, such as the query that reads back what a
 * command wrote. An error thrown deeper (a policy, a repository) is not seen here.
 */

const SRC = resolve(__dirname, '..');

/** An id in the path, and no refusal but the guards': the reason it has none. */
const NOTHING_TO_REFUSE: Readonly<Record<string, string>> = {
  'GET /v1/users/:userId/roles': 'an account that does not exist holds no roles',
};

interface Operation {
  readonly responses?: Readonly<Record<string, { readonly description?: string }>>;
}

const read = (file: string) => readFileSync(file, 'utf8');

const statusesOf = ({ responses = {} }: Operation) => Object.keys(responses);

/** What Nest answers: 201 to a POST and 200 to the rest, unless `@HttpCode` says. */
function answeredStatus(verb: string, controller: string): string {
  const [, name, number] = /@HttpCode\((?:HttpStatus\.(\w+)|(\d+))\)/.exec(controller) ?? [];
  if (name) return String(HttpStatus[name as keyof typeof HttpStatus]);
  return number ?? (verb === 'POST' ? '201' : '200');
}

/** The guards answer 401 and 403 on every route, so those say nothing of this one. */
const refusesOfItsOwn = (operation: Operation) =>
  statusesOf(operation).some((status) => /^4(?!01|03)/.test(status));

/** Every `XErrors.KEY` of the catalogs, by the code it answers. */
function errorCodes(catalogs: readonly string[]): ReadonlyMap<string, string> {
  return new Map(
    catalogs.flatMap((source) =>
      [...source.matchAll(/export const (\w+Errors)\b[^=]*= \{([\s\S]*?)\n\}/g)].flatMap(
        ([, catalog, body]) =>
          [...body.matchAll(/(\w+): \{\s*code: '([A-Z][A-Z0-9_]*)'/g)].map(
            ([, key, code]) => [`${catalog}.${key}`, code] as const,
          ),
      ),
    ),
  );
}

/** The codes a slice raises itself. */
const raisedBy = (sources: readonly string[], codes: ReadonlyMap<string, string>) => [
  ...new Set(
    sources
      .flatMap((source) => [...source.matchAll(/new AppError\(\s*(\w+Errors\.\w+)/g)])
      .flatMap(([, entry]) => codes.get(entry) ?? []),
  ),
];

/** Each handler's source, by the command or query it handles. */
const handlersByMessage = (sources: readonly string[]): ReadonlyMap<string, string> =>
  new Map(
    sources.flatMap((source) =>
      [...source.matchAll(/@(?:Command|Query)Handler\((\w+)\)/g)].map(
        ([, message]) => [message, source] as const,
      ),
    ),
  );

/** The handlers of what a controller sends, in its own slice or another. */
const handlersSentBy = (controller: string, handlers: ReadonlyMap<string, string>) =>
  [...controller.matchAll(/new (\w+(?:Command|Query))\(/g)].flatMap(
    ([, message]) => handlers.get(message) ?? [],
  );

const undocumented = ({ responses = {} }: Operation, codes: readonly string[]) => {
  const text = Object.values(responses)
    .map((response) => response.description ?? '')
    .join('\n');
  return codes.filter((code) => !new RegExp(`\\b${code}\\b`).test(text));
};

const { paths } = JSON.parse(read(join(SRC, '../openapi.json'))) as {
  paths: Readonly<Record<string, Readonly<Record<string, Operation>>>>;
};
const CODES = errorCodes(globSync(`${SRC}/**/*.errors.ts`).map(read));
const HANDLERS = handlersByMessage(globSync(`${SRC}/**/*-handler.ts`).map(read));

const routes = scanRoutes().routes.map(({ route, file }) => {
  const [verb, path] = route.split(' ');
  const operation = paths[`/api${path.replace(/:(\w+)/g, '{$1}')}`]?.[verb.toLowerCase()];
  return { route, verb, path, file: join(SRC, file), operation };
});
/** The routes with one use case in their file; a probe's controller holds several. */
const slices = routes.flatMap(({ operation, file, ...route }) => {
  if (!operation || !file.endsWith('.http.controller.ts')) return [];
  const controller = read(file);
  const sources = [controller, ...handlersSentBy(controller, HANDLERS)];
  return [{ ...route, operation, controller, sources }];
});

describe('what a route documents', () => {
  it('reads the routes and their errors, so an empty answer is not a blind one', () => {
    expect(slices.length).toBeGreaterThan(20);
    expect(slices.flatMap(({ sources }) => raisedBy(sources, CODES)).length).toBeGreaterThan(10);
  });

  it('gives the one success status the route answers', () => {
    const wrong = slices.filter(({ verb, operation, controller }) => {
      const success = statusesOf(operation).filter((status) => status.startsWith('2'));
      return success.join() !== answeredStatus(verb, controller);
    });
    expect(wrong.map(({ route }) => route)).toEqual([]);
  });

  it('names what a route that takes an id can refuse, or is listed with why it refuses nothing', () => {
    const silent = slices.filter(
      ({ path, operation }) => path.includes(':') && !refusesOfItsOwn(operation),
    );
    expect(silent.map(({ route }) => route).sort()).toEqual(Object.keys(NOTHING_TO_REFUSE).sort());
  });

  it('documents the code of every error its use cases raise themselves', () => {
    const missing = slices.flatMap(({ route, operation, sources }) =>
      undocumented(operation, raisedBy(sources, CODES)).map((code) => `${route} ${code}`),
    );
    expect(missing).toEqual([]);
  });
});

describe('the checks themselves', () => {
  it('expect 201 of a POST and 200 of the rest, unless the controller sets the status', () => {
    expect(answeredStatus('POST', '@Post()')).toBe('201');
    expect(answeredStatus('GET', '@Get()')).toBe('200');
    expect(answeredStatus('POST', '@Post()\n@HttpCode(200)')).toBe('200');
    expect(answeredStatus('DELETE', '@Delete()\n@HttpCode(HttpStatus.NO_CONTENT)')).toBe('204');
  });

  it('take the guards’ refusals for none of the route’s own', () => {
    expect(refusesOfItsOwn({ responses: { 200: {}, 401: {}, 403: {} } })).toBe(false);
    expect(refusesOfItsOwn({ responses: { 200: {}, 401: {}, 404: {} } })).toBe(true);
  });

  it('follow a raised entry to its code, and leave one that is only compared with', () => {
    const codes = errorCodes([
      `export const WidgetErrors = {\n  GONE: {\n    code: 'WIDGET_001',\n  },\n  FULL: {\n    code: 'WIDGET_002',\n  },\n} as const;`,
    ]);
    const source = `if (error.code === WidgetErrors.FULL.code) return;\nthrow new AppError(\n  WidgetErrors.GONE, {});`;

    expect(raisedBy([source], codes)).toEqual(['WIDGET_001']);
    expect(
      undocumented({ responses: { 404: { description: 'WIDGET_001 — Gone' } } }, [
        'WIDGET_001',
        'WIDGET_002',
      ]),
    ).toEqual(['WIDGET_002']);
  });

  it('follow a controller to every use case it sends, whichever slice handles it', () => {
    const made = '@CommandHandler(MakeWidgetCommand)\nexport class MakeWidgetCommandHandler {}';
    const readBack = '@QueryHandler(FindWidgetQuery)\nexport class FindWidgetQueryHandler {}';
    const controller = 'send(new MakeWidgetCommand({}));\nsend(new FindWidgetQuery(id));';

    expect(handlersSentBy(controller, handlersByMessage([readBack, made]))).toEqual([
      made,
      readBack,
    ]);
  });
});
