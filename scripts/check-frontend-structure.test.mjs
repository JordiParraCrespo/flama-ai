/**
 * The render-topology checks, run against trees built for the purpose.
 *
 * Running the checker over the repository only says the repository conforms
 * today; it cannot exercise a rule nothing currently breaks. The script reads
 * the tree beside it, so each case copies it into a scratch root with a
 * minimal app and asserts on what it reports.
 *
 * The fixtures build `apps/web`, so the suite goes when that app does.
 */
// flama:begin web
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';

const roots = [];
after(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/**
 * A scratch repo holding `apps/web` with `files`, and the checker's report on
 * it. `extra` is written from the repo's root, over the real debt list too:
 * the fixture owes nothing the repository does.
 */
function check(files, extra = {}) {
  // The space is deliberate: a root taken from `URL.pathname` comes out
  // percent-encoded under such a directory, and the checker then finds nothing.
  const root = mkdtempSync(join(tmpdir(), 'flama structure-'));
  roots.push(root);
  mkdirSync(join(root, 'scripts'));
  for (const script of ['check-frontend-structure.mjs', 'list-reads.mjs']) {
    copyFileSync(new URL(`./${script}`, import.meta.url), join(root, 'scripts', script));
  }
  // The feature name has to be a module of the product package.
  mkdirSync(join(root, 'packages/frontend/consumer/src/modules/things'), { recursive: true });
  const tree = {
    'scripts/list-read-debt.mjs': 'export const LIST_READ_DEBT = [];\n',
    'apps/web/package.json': JSON.stringify({ dependencies: { '@flama/shared': 'workspace:*' } }),
    ...Object.fromEntries(Object.entries(files).map(([path, text]) => [`apps/web/${path}`, text])),
    ...extra,
  };
  for (const [path, contents] of Object.entries(tree)) {
    const full = join(root, path);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, contents);
  }
  const run = spawnSync(process.execPath, [join(root, 'scripts/check-frontend-structure.mjs')], {
    encoding: 'utf8',
  });
  return `${run.stdout}${run.stderr}`;
}

const FORWARDING_SECTION = `import { ThingForm } from '@/features/things/forms/thing-form';
export function ThingCard({ groups, onSave }: { groups: string[]; onSave: () => void }) {
  return <ThingForm groups={groups} onSave={onSave} />;
}
`;

test('a section that only hands a data prop on is reported', () => {
  const report = check({ 'src/features/things/sections/thing-card.tsx': FORWARDING_SECTION });
  assert.match(report, /thing-card\.tsx: `groups` is only handed on/);
  assert.doesNotMatch(report, /`onSave` is only handed on/);
});

test('a section that reads the prop as well passes', () => {
  const report = check({
    'src/features/things/sections/thing-card.tsx': `import { ThingForm } from '@/features/things/forms/thing-form';
export function ThingCard({ groups }: { groups: string[] }) {
  return <ThingForm groups={groups} empty={groups.length === 0} />;
}
`,
  });
  assert.doesNotMatch(report, /is only handed on/);
});

test('a form may hand data on: it cannot fetch', () => {
  const report = check({
    'src/features/things/forms/thing-form.tsx': FORWARDING_SECTION.replace(
      'ThingCard',
      'ThingFormBody',
    ),
  });
  assert.doesNotMatch(report, /is only handed on/);
});

test('React Hook Form control handed to a leaf is the prescribed shape', () => {
  const report = check({
    'src/features/things/sections/thing-rows.tsx': `import { ThingRow } from '@/features/things/components/thing-row';
export function ThingRows({ control }: { control: unknown }) {
  return <ThingRow control={control} />;
}
`,
  });
  assert.doesNotMatch(report, /is only handed on/);
});

test('a route that subscribes only to feed one section is reported', () => {
  const report = check({
    'src/routes/things.tsx': `import { useThings } from '@flama/frontend-consumer/react';
import { ThingList } from '@/features/things/sections/thing-list';
function ThingsPage() {
  const things = useThings();
  return <ThingList rows={things.data} />;
}
`,
  });
  assert.match(
    report,
    /routes\/things\.tsx: subscribes to `things` only to hand it to <ThingList \/>/,
  );
});

test('a route that reads the result itself passes', () => {
  const report = check({
    'src/routes/things.tsx': `import { useThings } from '@flama/frontend-consumer/react';
import { ThingList } from '@/features/things/sections/thing-list';
function ThingsPage() {
  const things = useThings();
  return <ThingList />;
}
`,
  });
  assert.doesNotMatch(report, /subscribes to/);
});

const CAPPED = 'export const QUERY = { limit: 100 };\n';

test('a fixed limit is reported in every client of the API, wherever its source is', () => {
  const report = check(
    { 'src/features/things/hooks/use-names.ts': CAPPED },
    {
      'packages/frontend/consumer/src/modules/things/things.repository.ts': CAPPED,
      // An Expo app has no src/: its screens are at the app's root.
      'apps/phone/package.json': JSON.stringify({ dependencies: { '@flama/shared': '*' } }),
      'apps/phone/features/things/screens/things.tsx': CAPPED,
      'apps/phone/ios/build.ts': CAPPED,
      // The server of the lists, and an app that calls no API.
      'apps/api/package.json': JSON.stringify({ dependencies: { '@flama/shared': '*' } }),
      'apps/api/src/app.module.ts': CAPPED,
      'apps/gallery/package.json': JSON.stringify({ dependencies: {} }),
      'apps/gallery/src/example.tsx': CAPPED,
    },
  );
  assert.match(report, /apps\/web\/src\/features\/things\/hooks\/use-names\.ts:1: a fixed `limit`/);
  assert.match(report, /things\.repository\.ts:1: a fixed `limit`/);
  assert.match(report, /apps\/phone\/features\/things\/screens\/things\.tsx:1: a fixed `limit`/);
  assert.doesNotMatch(report, /app\.module\.ts|example\.tsx|ios\/build\.ts/);
});

test('a fixed limit with its bound named passes', () => {
  const report = check({
    'src/features/things/hooks/use-names.ts':
      '// Bounded: three are named and the total counts the rest\nexport const QUERY = { limit: 3 };\n',
  });
  assert.doesNotMatch(report, /a fixed `limit`/);
});

test('a debt entry excuses one problem, and is an error once the problem is gone', () => {
  const debt = (...entries) => ({
    'scripts/list-read-debt.mjs': `export const LIST_READ_DEBT = ${JSON.stringify(entries)};\n`,
  });
  const path = 'apps/web/src/features/things/hooks/use-names.ts';
  const entry = { path, kind: 'fixed-limit', reason: 'the picker has no search yet' };
  const file = 'src/features/things/hooks/use-names.ts';

  assert.doesNotMatch(check({ [file]: CAPPED }, debt(entry)), /use-names\.ts/);
  // The second read in the same file is a problem of its own.
  assert.match(
    check({ [file]: `${CAPPED}\n${CAPPED}` }, debt(entry)),
    /use-names\.ts:3: a fixed `limit`/,
  );
  assert.match(check({}, debt(entry)), /use-names\.ts: no longer reports "fixed-limit"/);
  assert.match(check({ [file]: CAPPED }, debt({ ...entry, reason: '' })), /gives no reason/);
});
// flama:end web
