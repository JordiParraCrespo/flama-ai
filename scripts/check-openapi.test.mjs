/**
 * What counts as stale: whatever the generator changes in the working copy,
 * and nothing the author had already changed. The generators here are stand-ins
 * over a throwaway repository; `pnpm check:openapi` runs the real one.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { changedBy } from './check-openapi.mjs';

const roots = [];
after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/** A repository with a committed document and client, and a writer into it. */
function checkout() {
  const root = mkdtempSync(join(tmpdir(), 'flama-openapi-'));
  roots.push(root);
  const write = (file, text) => writeFileSync(join(root, file), text);
  write('.gitignore', 'dist.js\n');
  write('openapi.json', 'v1\n');
  write('client.ts', 'v1\n');
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '.'], { cwd: root });
  return { root, write };
}

test('a generator that writes what is committed changes nothing, its build output aside', () => {
  const { root, write } = checkout();
  const generate = () => {
    write('openapi.json', 'v1\n');
    write('client.ts', 'v1\n');
    write('dist.js', 'built\n');
  };
  assert.deepEqual(changedBy(root, generate), []);
});

test('a stale file, a new one and a dropped one are each named', () => {
  const { root, write } = checkout();
  const generate = () => {
    write('openapi.json', 'v2\n');
    write('new-route.ts', 'v2\n');
    rmSync(join(root, 'client.ts'));
  };
  assert.deepEqual(changedBy(root, generate), ['client.ts', 'new-route.ts', 'openapi.json']);
});

test('uncommitted work passes when it is what the generator writes, and fails when it is not', () => {
  const { root, write } = checkout();
  write('openapi.json', 'v2\n');
  write('handler.ts', 'work in progress\n');
  assert.deepEqual(
    changedBy(root, () => write('openapi.json', 'v2\n')),
    [],
  );
  // Back to the committed text: the edit in the working copy was the stale one.
  assert.deepEqual(
    changedBy(root, () => write('openapi.json', 'v1\n')),
    ['openapi.json'],
  );
});
