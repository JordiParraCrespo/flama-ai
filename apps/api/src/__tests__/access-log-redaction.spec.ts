import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { scanRoutes } from './route-scopes';

/**
 * A web app's nginx writes every request's path to its access log. A route
 * that carries a credential in its path (a password reset's token) has that
 * segment written as `[redacted]` by one `map` in the app's `nginx.conf`,
 * which lists the routes by hand. This finds every such route, in the
 * controllers and in Better Auth, and runs a request for each through each
 * app's map: a new route the map misses fails here, rather than leaking its
 * secret into the log.
 *
 * A route param counts as a credential when its name says token, secret,
 * ticket or key; one that only sounds like it is listed in `NOT_A_CREDENTIAL`
 * with what it holds.
 */

const REPO = resolve(__dirname, '../../../..');
const BETTER_AUTH_CONFIG = resolve(__dirname, '../auth/infrastructure/better-auth.config.ts');
const BETTER_AUTH_BASE_PATH = '/api/auth';
const API_PREFIX = '/api';

const CREDENTIAL_PARAM = /token|secret|ticket|key/i;

/** Route paths (no verb, no `/api`) whose credential-sounding param is not one. */
const NOT_A_CREDENTIAL: Record<string, string> = {
  // flama:plugins access-log-not-a-credential
};

const SECRET = 'S3CRET-in-the-path';

/** Every app served by nginx: a pruned app has no config, and nothing to check. */
function nginxConfs(): string[] {
  const apps = join(REPO, 'apps');
  return readdirSync(apps)
    .map((name) => join(apps, name, 'nginx.conf'))
    .filter((path) => existsSync(path));
}

/** `path` as a request would send it: the credential param a secret, every other param a plain id. */
function requestPath(path: string): string {
  return path.replace(/:([A-Za-z]\w*)/g, (_, name: string) =>
    CREDENTIAL_PARAM.test(name) ? SECRET : 'some-id',
  );
}

/** Every path that holds a credential-named param, its prefix included. */
function credentialPaths(paths: Iterable<string>, prefix: string): string[] {
  const found = new Set<string>();
  for (const path of paths) {
    const params = [...path.matchAll(/:([A-Za-z]\w*)/g)].map((match) => match[1]);
    if (params.some((name) => CREDENTIAL_PARAM.test(name)) && !(path in NOT_A_CREDENTIAL)) {
      found.add(`${prefix}${path}`);
    }
  }
  return [...found].sort();
}

/** The controllers' route paths, verb and duplicates dropped. */
function controllerPaths(): string[] {
  const { routes, unreadable } = scanRoutes();
  // A controller the scan could not read is a route it could not check.
  if (unreadable.length > 0) throw new Error(`unreadable routes:\n${unreadable.join('\n')}`);
  return [...new Set(routes.map(({ route }) => route.slice(route.indexOf(' ') + 1)))];
}

/** Every route path Better Auth's build declares, its plugins' included. */
function betterAuthPaths(): string[] {
  const root = dirname(require.resolve('better-auth'));
  const paths = new Set<string>();
  const walk = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.mjs')) {
        for (const match of readFileSync(path, 'utf8').matchAll(
          /["'`](\/[\w/.-]*:\w+[\w/:.-]*)["'`]/g,
        )) {
          paths.add(match[1]);
        }
      }
    }
  };
  walk(root);
  return [...paths];
}

/** The `$flama_log_uri` map's regex rules, as JavaScript: what each rewrites a path to. */
function nginxRedaction(conf: string): (uri: string) => string {
  const text = readFileSync(conf, 'utf8');
  const block = /map \$uri \$flama_log_uri \{([\s\S]*?)\n\}/.exec(text)?.[1];
  if (!block) throw new Error(`no \`map $uri $flama_log_uri\` block in ${conf}`);
  const rules = [...block.matchAll(/^\s*"~(.+)"\s+"(.+)";$/gm)].map(([, pattern, replacement]) => ({
    pattern: new RegExp(pattern),
    replacement: replacement.replace(/\$\{(\w+)\}/g, '$<$1>'),
  }));
  if (rules.length === 0)
    throw new Error(`the \`$flama_log_uri\` map in ${conf} has no regex rule`);
  return (uri) => {
    // nginx's `map` takes the first regex that matches, in the order written.
    const rule = rules.find(({ pattern }) => pattern.test(uri));
    return rule ? uri.replace(rule.pattern, rule.replacement) : uri;
  };
}

const routes = [
  ...credentialPaths(controllerPaths(), API_PREFIX),
  ...credentialPaths(betterAuthPaths(), BETTER_AUTH_BASE_PATH),
];

describe('routes with a credential in their path', () => {
  it('are found, in the controllers and in Better Auth', () => {
    expect(readFileSync(BETTER_AUTH_CONFIG, 'utf8')).toContain(
      `basePath: '${BETTER_AUTH_BASE_PATH}'`,
    );
    // The one the map was written for: if the scan stops seeing it, it is the
    // scan that broke.
    expect(routes).toContain('/api/auth/reset-password/:token');
  });

  it('lists only routes that exist as not holding a credential', () => {
    const paths = new Set(controllerPaths());
    for (const path of Object.keys(NOT_A_CREDENTIAL)) expect(paths).toContain(path);
  });
});

describe.each(nginxConfs().map((conf) => relative(REPO, conf)))('the access log of %s', (conf) => {
  const redact = nginxRedaction(join(REPO, conf));

  it('logs no query string or raw request line', () => {
    const text = readFileSync(join(REPO, conf), 'utf8');
    const access = [...text.matchAll(/^\s*access_log\s+\S+\s+(\w+)/gm)].map((match) => match[1]);
    expect(access).toEqual(['flama']);
    const format = /log_format flama ([\s\S]*?);/.exec(text)?.[1] ?? '';
    expect(format).toContain('$flama_log_uri');
    expect(format).toContain('$flama_referer');
    expect(format).not.toMatch(/\$request\b|\$request_uri|\$args|\$query_string|\$http_referer/);
  });

  it.each(routes)('writes no credential of %s', (route) => {
    const logged = redact(requestPath(route));

    expect(logged).not.toContain(SECRET);
    expect(logged).toContain('[redacted]');
  });

  it('keeps the rest of the path, so a log line still says what was asked', () => {
    expect(redact(`/api/auth/reset-password/${SECRET}/extra`)).toBe(
      '/api/auth/reset-password/[redacted]/extra',
    );
    expect(redact('/api/v1/users/some-id')).toBe('/api/v1/users/some-id');
  });
});
