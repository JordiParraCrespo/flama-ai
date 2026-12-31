import { globSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * A client shows an API error by its code, from `errors.byCode` in the person's
 * locale, and a code with no message there reads as a generic sentence. The
 * compiler sees the catalog entry and not the message, so a missing one fails
 * here. A code declared twice would show one error's message for the other.
 */

const REPO_ROOT = resolve(__dirname, '../../../..');

/** The modules' catalogs, and the codes a backend package refuses with by itself. */
const sources = globSync([
  join(REPO_ROOT, 'apps/api/src/**/*.errors.ts'),
  join(REPO_ROOT, 'packages/backend/*/src/**/*.ts'),
]).filter((file) => !/__tests__|\.spec\./.test(file));

/** The lines of a comment are left out: an example may name any code. */
const codes = sources.flatMap((file) =>
  [
    ...readFileSync(file, 'utf8')
      .replace(/^\s*[/*].*$/gm, '')
      .matchAll(/code:\s*'([A-Z][A-Z0-9_]*)'/g),
  ].map(([, code]) => code),
);

const catalogs = globSync(join(REPO_ROOT, 'packages/translations/*/index.json')).map((file) => ({
  locale: dirname(file).split('/').at(-1),
  translated: new Set(Object.keys(JSON.parse(readFileSync(file, 'utf8')).errors?.byCode ?? {})),
}));

describe('error code translations', () => {
  it('finds the codes and locales to check', () => {
    expect(codes).toEqual(expect.arrayContaining(['AUTH_001', 'USER_001', 'VALIDATION_FAILED']));
    expect(catalogs.length).toBeGreaterThan(1);
  });

  it('declares each code exactly once', () => {
    expect(codes.filter((code, index) => codes.indexOf(code) !== index)).toEqual([]);
  });

  it('has a message for every code in every locale', () => {
    const missing = catalogs.flatMap(({ locale, translated }) =>
      codes.filter((code) => !translated.has(code)).map((code) => `${locale}: ${code}`),
    );
    expect(missing).toEqual([]);
  });
});
