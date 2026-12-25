#!/usr/bin/env node
/**
 * Fails when `apps/api/openapi.json` or the client generated from it is not
 * what the code generates: a route or a DTO changed, and nobody regenerated.
 *
 * It runs the project's own generator and compares the working copy before and
 * after, so it names no generated path, and it holds in an API-only project,
 * whose generator writes the document alone. Files that were already edited do
 * not count against it, only what the generator changed; those changes are
 * left in place, being the fix. The API's workspace dependencies have to be
 * built, as for any API build.
 *
 * Run: pnpm check:openapi
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The generators a project may have, most complete first. */
const GENERATORS = ['generate:api-client', 'generate:openapi'];

/** Every file that differs from the index, or is not in it, with its content's hash. */
function workingCopy(root) {
  const listed = execFileSync(
    'git',
    ['ls-files', '-z', '--modified', '--others', '--exclude-standard'],
    { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  const files = [...new Set(listed.split('\0').filter(Boolean))];
  return new Map(
    files.map((file) => {
      const path = join(root, file);
      if (!existsSync(path)) return [file, 'deleted'];
      return [file, createHash('sha256').update(readFileSync(path)).digest('hex')];
    }),
  );
}

/** Run `generate` in `root` and return the files it changed. */
export function changedBy(root, generate) {
  const before = workingCopy(root);
  generate();
  const after = workingCopy(root);
  return [...new Set([...before.keys(), ...after.keys()])]
    .filter((file) => before.get(file) !== after.get(file))
    .sort();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const { scripts } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const generator = GENERATORS.find((name) => scripts[name]);
  const changed = changedBy(root, () => {
    const { status } = spawnSync('pnpm', [generator], { cwd: root, stdio: 'inherit' });
    if (status !== 0) {
      console.error(`\npnpm ${generator} failed, so nothing was compared.`);
      process.exit(1);
    }
  });
  if (changed.length > 0) {
    console.error('\nGenerated files were not what the API generates:\n');
    for (const file of changed) console.error(`  ${file}`);
    console.error(`\n\`pnpm ${generator}\` has just rewritten them here: review and commit them.`);
    process.exit(1);
  }
  console.log('Generated files match the API.');
}
