/**
 * Which API module may import from which is written down in
 * `apps/api/module-graph.json`. A module that starts importing from one it is
 * not listed against fails, so a new coupling between features is a reviewed
 * edit to that file rather than a line nobody notices; a listed edge nothing
 * uses any more fails too, so the graph only ever shrinks silently.
 *
 * Modules never form a cycle, listed or not, and a type-only import counts:
 * two modules that need each other's types cannot be read, moved or replaced
 * apart. `no-circular` in `.dependency-cruiser.cjs` sees only files that
 * import each other, so a module cycle through unrelated files passes it. The
 * kernel is outside this, as it is outside the list: every module imports it,
 * and `auth` and `authz` list what they import back.
 *
 * The edges are dependency-cruiser's, read with the same parser and tsconfig
 * as `pnpm --filter @flama/api arch`, so the two checks never disagree on what
 * imports what. Run with `pnpm check:api-structure`.
 *
 * Optional modules. The starter's own (`organizations`) are entries and edges
 * like any other, and its `features.json` entry removes them on a prune with
 * `json` edits, so a pruned project's graph is exact. A plugin's module is
 * held once the graph names it — the plugin carries its entry and edges as
 * `json` edits of its own. Until it does, a module that `features.json` gives
 * to a plugin and the graph does not name is left out, in both directions,
 * and named in the output, so installing an older plugin does not fail here.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cruise } from 'dependency-cruiser';
import extractTSConfig from 'dependency-cruiser/config-utl/extract-ts-config';

const root = fileURLToPath(new URL('..', import.meta.url)).replace(/\/$/, '');

/**
 * Every module may import from the authentication kernel and the authorization
 * module without saying so: guards, policies and the current user are what
 * every feature is built on.
 */
const KERNELS = new Set(['auth', 'authz']);

/** Directories under `src` that are not feature modules. */
const NON_MODULES = new Set(['config', 'database', 'migrations', '__tests__']);

/** Tests are held to the structure contract, not to the dependency direction. */
const TESTS = '\\.spec\\.ts$|/__tests__/';

const moduleOf = (path) => /^src\/([^/]+)\//.exec(path)?.[1];

/** The modules each module's production code imports from, kernels left out. */
async function moduleImports(apiDir, modules) {
  const known = new Set(modules);
  const tsConfigFile = join(apiDir, 'tsconfig.json');
  const cwd = process.cwd();
  process.chdir(apiDir);
  try {
    const { output } = await cruise(
      ['src'],
      {
        tsPreCompilationDeps: true,
        doNotFollow: { path: 'node_modules' },
        exclude: { path: TESTS },
        ...(existsSync(tsConfigFile) ? { tsConfig: { fileName: tsConfigFile } } : {}),
      },
      undefined,
      existsSync(tsConfigFile) ? { tsConfig: extractTSConfig(tsConfigFile) } : {},
    );
    const graph = new Map(modules.map((name) => [name, new Map()]));
    for (const { source, dependencies } of output.modules) {
      const from = moduleOf(source);
      if (!known.has(from)) continue;
      for (const { resolved } of dependencies) {
        const to = moduleOf(resolved);
        if (to === from || !known.has(to) || KERNELS.has(to)) continue;
        if (!graph.get(from).has(to)) graph.get(from).set(to, source);
      }
    }
    return graph;
  } finally {
    process.chdir(cwd);
  }
}

/** The shortest way from `from` back to itself, as module names, or undefined. */
function cycleThrough(graph, from) {
  const cameFrom = new Map();
  const queue = [from];
  for (const at of queue) {
    for (const to of [...graph.get(at).keys()].sort()) {
      if (to === from) {
        const path = [from];
        for (let step = at; step !== from; step = cameFrom.get(step)) path.unshift(step);
        return [from, ...path];
      }
      if (cameFrom.has(to)) continue;
      cameFrom.set(to, at);
      queue.push(to);
    }
  }
  return undefined;
}

/**
 * One shortest cycle for each module that is in one, as `{ from, to }` steps,
 * each cycle reported once however many of its modules it was found from.
 */
function moduleCycles(graph) {
  const found = new Map();
  for (const name of [...graph.keys()].sort()) {
    const cycle = cycleThrough(graph, name);
    if (!cycle) continue;
    const steps = cycle.slice(1).map((to, i) => ({ from: cycle[i], to }));
    const key = steps
      .map(({ from, to }) => `${from}>${to}`)
      .sort()
      .join();
    if (!found.has(key)) found.set(key, steps);
  }
  return [...found.values()];
}

/**
 * The API modules `features.json` gives to an installed plugin, read from the
 * entry's `paths` (`apps/api/src/<module>`). Empty when there is no manifest.
 */
function pluginModules(featuresFile) {
  if (!featuresFile || !existsSync(featuresFile)) return new Set();
  const { features = {} } = JSON.parse(readFileSync(featuresFile, 'utf8'));
  const owned = new Set();
  for (const feature of Object.values(features)) {
    if (!feature?.plugin) continue;
    for (const path of feature.paths ?? []) {
      const match = /^apps\/api\/src\/([^/]+)\/?$/.exec(path);
      if (match) owned.add(match[1]);
    }
  }
  return owned;
}

/**
 * Check `apiDir`'s `src` against its `module-graph.json`. Returns the
 * failures, each `{ kind, message }`, and the plugin modules left out.
 *
 * @param {string} apiDir
 * @param {{ featuresFile?: string }} [options]
 */
export async function checkModuleGraph(apiDir, { featuresFile } = {}) {
  const errors = [];
  const fail = (kind, message) => errors.push({ kind, message });
  const modules = readdirSync(join(apiDir, 'src'), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !NON_MODULES.has(entry.name))
    .map((entry) => entry.name);
  const listed = JSON.parse(readFileSync(join(apiDir, 'module-graph.json'), 'utf8')).modules ?? {};
  for (const [from, targets] of Object.entries(listed)) {
    if (Array.isArray(targets)) continue;
    fail(
      'module-graph-malformed',
      `module-graph.json lists ${from} with ${JSON.stringify(targets)}: list module names in an array`,
    );
    listed[from] = [];
  }
  const named = new Set(Object.keys(listed));
  const unheld = new Set(
    [...pluginModules(featuresFile)].filter((name) => modules.includes(name) && !named.has(name)),
  );
  const actual = await moduleImports(apiDir, modules);
  for (const [from, targets] of actual) {
    if (unheld.has(from)) continue;
    for (const [to, file] of targets) {
      if (unheld.has(to) || listed[from]?.includes(to)) continue;
      fail(
        'module-dependency-unlisted',
        `src/${from} imports from ${to} (${file}), which module-graph.json does not list: add "${to}" under "${from}" in apps/api/module-graph.json if the coupling is meant, or import through a port instead`,
      );
    }
  }
  const held = [...actual].filter(([name]) => !unheld.has(name));
  const heldGraph = new Map(
    held.map(([name, targets]) => [name, new Map([...targets].filter(([to]) => !unheld.has(to)))]),
  );
  for (const steps of moduleCycles(heldGraph)) {
    const path = [steps[0].from, ...steps.map(({ to }) => to)].join(' → ');
    const files = steps.map(({ from, to }) => `${actual.get(from).get(to)} imports from ${to}`);
    fail(
      'module-dependency-cycle',
      `modules import each other: ${path} (${files.join('; ')}). Let one side own the port the other implements`,
    );
  }
  for (const [from, targets] of Object.entries(listed)) {
    for (const to of targets) {
      if (actual.get(from)?.has(to)) continue;
      fail(
        'module-dependency-unused',
        `module-graph.json lists ${from} → ${to}, but nothing in src/${from} imports from ${to} any more: delete it`,
      );
    }
  }
  return { errors, unheld: [...unheld].sort() };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { errors, unheld } = await checkModuleGraph(join(root, 'apps/api'), {
    featuresFile: join(root, 'scripts/starter/features.json'),
  });
  if (errors.length > 0) {
    for (const { kind, message } of errors) console.error(`✗ [${kind}] ${message}`);
    process.exit(1);
  }
  const edges = Object.values(
    JSON.parse(readFileSync(join(root, 'apps/api/module-graph.json'), 'utf8')).modules,
  );
  console.log(
    `API module graph: ${edges.flat().length} listed dependencies, all in use, none unlisted, no cycles.`,
  );
  if (unheld.length > 0) {
    console.log(
      `  Not held: ${unheld.join(', ')} — a plugin's module the graph does not name yet; its plugin's json edits add the entry.`,
    );
  }
}
