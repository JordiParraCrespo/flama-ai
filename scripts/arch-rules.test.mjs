/**
 * The dependency-cruiser rules nothing in the repository breaks today, run
 * over trees built to break them: `pnpm arch` only says the repository
 * conforms, never that a rule still bites. Each tree goes through the config
 * the API or a backend package runs with, options and resolver included.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { cruise } from 'dependency-cruiser';
import extractTSConfig from 'dependency-cruiser/config-utl/extract-ts-config';

const require = createRequire(import.meta.url);
const API = require('../apps/api/.dependency-cruiser.cjs');
const BACKEND = require('../packages/tsconfig/depcruise/backend-package.cjs')({ name: 'fixture' });

const roots = [];
after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/** The violations of `rule` in a tree of files, as `from -> to`. */
async function violations(config, rule, files) {
  const found = config.forbidden.find(({ name }) => name === rule);
  assert.ok(found, `the config declares ${rule}`);
  const root = mkdtempSync(join(tmpdir(), 'flama-arch-'));
  roots.push(root);
  const tree = {
    'tsconfig.json': JSON.stringify({ compilerOptions: { paths: { '@/*': ['./src/*'] } } }),
    ...files,
  };
  for (const [path, contents] of Object.entries(tree)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), contents);
  }
  const cwd = process.cwd();
  process.chdir(root);
  try {
    const { output } = await cruise(
      ['src'],
      { ...config.options, ruleSet: { forbidden: [found] }, validate: true },
      undefined,
      { tsConfig: extractTSConfig(join(root, 'tsconfig.json')) },
    );
    return output.summary.violations.map(({ from, to }) => `${from} -> ${to}`).sort();
  } finally {
    process.chdir(cwd);
  }
}

const HELPER = 'src/widget/__tests__/widget-fakes.ts';
const TESTS = {
  [HELPER]: 'export const fake = 1;\nexport type Fake = 1;',
  'src/widget/domain/__tests__/widget.policy.spec.ts': 'export const suite = 1;',
  'src/widget/domain/__tests__/widget-rows.ts': 'export const rows = 1;',
};

for (const [name, config] of [
  ['the API', API],
  ['a backend package', BACKEND],
]) {
  test(`${name}: production code that imports a spec or a test helper is refused`, async () => {
    const policy = 'src/widget/domain/widget.policy.ts';
    for (const [line, target] of [
      ["import { fake } from '../__tests__/widget-fakes';", HELPER],
      ["import type { Fake } from '../__tests__/widget-fakes';", HELPER],
      ["export * from '../__tests__/widget-fakes';", HELPER],
      ["export const load = () => import('../__tests__/widget-fakes');", HELPER],
      ["import { fake } from '@/widget/__tests__/widget-fakes';", HELPER],
      [
        "import { suite } from './__tests__/widget.policy.spec';",
        'src/widget/domain/__tests__/widget.policy.spec.ts',
      ],
      [
        "import { rows } from './__tests__/widget-rows';",
        'src/widget/domain/__tests__/widget-rows.ts',
      ],
    ]) {
      assert.deepEqual(
        await violations(config, 'production-imports-no-tests', {
          ...TESTS,
          [policy]: `${line}\nexport const rule = 1;\n`,
        }),
        [`${policy} -> ${target}`],
        line,
      );
    }
  });

  test(`${name}: a test imports tests, and a mention or a testing/ folder is not one`, async () => {
    assert.deepEqual(
      await violations(config, 'production-imports-no-tests', {
        ...TESTS,
        'src/widget/domain/__tests__/other.spec.ts':
          "import { fake } from '../../__tests__/widget-fakes';\nexport const f = fake;",
        'src/testing/expect-widget.ts': 'export const expectWidget = 1;',
        'src/index.ts':
          "export * from './testing/expect-widget';\nexport const where = './widget/__tests__/widget-fakes';",
      }),
      [],
    );
  });
}

test('TypeORM and its models stay out of application/ and the inbound adapters', async () => {
  const model = 'src/widget/database/widget.orm-entity.ts';
  for (const layer of ['application', 'guards', 'decorators', 'interceptors', 'queries/find']) {
    const file = `src/widget/${layer}/widget.thing.ts`;
    const up = '../'.repeat(layer.split('/').length);
    const tree = {
      [model]: 'export class WidgetOrmEntity {}',
      'node_modules/typeorm/package.json': '{"name":"typeorm","main":"index.js"}',
      'node_modules/typeorm/index.js': 'exports.Repository = class {};',
      [file]: `import { Repository } from 'typeorm';\nimport { WidgetOrmEntity } from '${up}database/widget.orm-entity';\nexport const t = [Repository, WidgetOrmEntity];`,
    };
    assert.deepEqual(await violations(API, 'orm-entity-stays-in-database', tree), [
      `${file} -> ${model}`,
    ]);
    assert.deepEqual(await violations(API, 'typeorm-stays-in-the-adapters', tree), [
      `${file} -> node_modules/typeorm/index.js`,
    ]);
  }
});

test('src/config imports no feature module', async () => {
  assert.deepEqual(
    await violations(API, 'config-imports-no-module', {
      'src/widget/domain/limits.policy.ts': 'export const max = 1;',
      'src/config/env.ts': 'export const env = 1;',
      'src/config/app.config.ts':
        "import { env } from './env';\nimport { max } from '../widget/domain/limits.policy';\nexport const c = [env, max];",
    }),
    ['src/config/app.config.ts -> src/widget/domain/limits.policy.ts'],
  );
});
