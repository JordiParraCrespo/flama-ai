/**
 * The module-graph ratchet, tested against API trees built for the purpose:
 * running it over the repository only says the graph matches today, never
 * that a new or a dropped edge is caught.
 */
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { checkModuleGraph } from './check-api-module-graph.mjs';

const roots = [];
after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const TSCONFIG = JSON.stringify({ compilerOptions: { paths: { '@/*': ['./src/*'] } } });

async function run(files, modules, features) {
  const root = mkdtempSync(join(tmpdir(), 'flama-module-graph-'));
  roots.push(root);
  const all = {
    'tsconfig.json': TSCONFIG,
    'module-graph.json': JSON.stringify({ modules }),
    'src/gadget/gadget.module.ts': 'export class GadgetModule {}',
    'src/auth/auth.module.ts': 'export class AuthModule {}',
    ...(features ? { 'features.json': JSON.stringify({ features }) } : {}),
    ...files,
  };
  for (const [path, contents] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), contents);
  }
  return checkModuleGraph(root, features ? { featuresFile: join(root, 'features.json') } : {});
}

async function check(files, modules, features) {
  return (await run(files, modules, features)).errors.map((e) => e.kind).sort();
}

const IMPORTS_GADGET = {
  'src/widget/widget.mapper.ts':
    "import { GadgetModule } from '../gadget/gadget.module';\nimport { AuthModule } from '@/auth/auth.module';\nexport const m = [GadgetModule, AuthModule];",
};

test('an import between modules the graph lists is allowed, and the kernel needs no entry', async () => {
  assert.deepEqual(await check(IMPORTS_GADGET, { widget: ['gadget'] }), []);
});

test('a module importing from one the graph does not list is reported, through a relative path or the @/ alias', async () => {
  assert.deepEqual(await check(IMPORTS_GADGET, {}), ['module-dependency-unlisted']);
  const alias = {
    'src/widget/widget.mapper.ts':
      "import { GadgetModule } from '@/gadget/gadget.module';\nexport const m = GadgetModule;",
  };
  assert.deepEqual(await check(alias, {}), ['module-dependency-unlisted']);
});

test('a listed dependency nothing imports any more is reported, and a spec importing across does not count', async () => {
  const spec = {
    'src/widget/widget.mapper.ts': 'export const m = 1;',
    'src/widget/__tests__/widget.spec.ts':
      "import { GadgetModule } from '../../gadget/gadget.module';\nexport const s = GadgetModule;",
  };
  assert.deepEqual(await check(spec, { widget: ['gadget'] }), ['module-dependency-unused']);
});

test('a graph entry that is not an array is refused, not matched by substring', async () => {
  assert.deepEqual(await check(IMPORTS_GADGET, { widget: 'gadget' }), [
    'module-dependency-unlisted',
    'module-graph-malformed',
  ]);
});

const PLUGIN = { gadget: { plugin: true, paths: ['apps/api/src/gadget'] } };

test("a plugin's module the graph does not name is left out both ways, and named as not held", async () => {
  const both = {
    ...IMPORTS_GADGET,
    'src/gadget/gadget.mapper.ts':
      "import { WidgetMapper } from '../widget/widget.mapper';\nexport const g = WidgetMapper;",
  };
  const result = await run(both, {}, PLUGIN);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.unheld, ['gadget']);
});

test("a plugin's module the graph names is held like any other", async () => {
  const result = await run(IMPORTS_GADGET, { gadget: [] }, PLUGIN);
  assert.deepEqual(
    result.errors.map((e) => e.kind),
    ['module-dependency-unlisted'],
  );
  assert.deepEqual(result.unheld, []);
});

test('a module the starter ships is never left out, whatever features.json says of others', async () => {
  const notAPlugin = { gadget: { paths: ['apps/api/src/gadget'] } };
  assert.deepEqual(await check(IMPORTS_GADGET, {}, notAPlugin), ['module-dependency-unlisted']);
});

test('two modules importing each other are a cycle even when listed, through unrelated files and types alone', async () => {
  const { errors } = await run(
    {
      'src/widget/widget.mapper.ts':
        "import type { Gadget } from '../gadget/gadget.types';\nexport const m = (g: Gadget) => g;",
      'src/widget/widget.port.ts': 'export interface WidgetPort { id: string }',
      'src/gadget/gadget.types.ts': 'export interface Gadget { id: string }',
      'src/gadget/gadget.adapter.ts':
        "import type { WidgetPort } from '../widget/widget.port';\nexport const a = (w: WidgetPort) => w;",
    },
    { widget: ['gadget'], gadget: ['widget'] },
  );
  assert.deepEqual(
    errors.map((e) => e.kind),
    ['module-dependency-cycle'],
  );
  assert.match(errors[0].message, /gadget → widget → gadget/);
  assert.match(errors[0].message, /src\/gadget\/gadget\.adapter\.ts imports from widget/);
});

test('a cycle through a third module is reported once, and a shared dependency is not one', async () => {
  const chain = {
    'src/widget/a.ts': "import { b } from '../gadget/b';\nexport const a = b;",
    'src/gadget/b.ts': "import { c } from '../doodad/c';\nexport const b = c;",
    'src/doodad/c.ts': 'export const c = 1;',
  };
  assert.deepEqual(
    await check(
      {
        ...chain,
        'src/doodad/d.ts': "export const d = () => import('../widget/e');",
        'src/widget/e.ts': 'export const e = 1;',
      },
      { widget: ['gadget'], gadget: ['doodad'], doodad: ['widget'] },
    ),
    ['module-dependency-cycle'],
  );
  assert.deepEqual(
    await check(
      { ...chain, 'src/widget/f.ts': "import { c } from '../doodad/c';\nexport const f = c;" },
      { widget: ['doodad', 'gadget'], gadget: ['doodad'] },
    ),
    [],
  );
});
