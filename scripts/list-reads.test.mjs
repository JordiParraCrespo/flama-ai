import assert from 'node:assert/strict';
import { test } from 'node:test';
import { listReadProblems } from './list-reads.mjs';

/**
 * A picker fed `{ limit: 100 }` cannot reach the 101st record, and a pager
 * drawn in the browser looks complete over a list the API cut short. Both look
 * right with ten rows. These hold the client to asking the API for pages.
 */

const kinds = (source) => listReadProblems(source).map((p) => p.kind);

test('a fixed limit sent to the API is reported, with the line it is on', () => {
  const source = 'const a = 1;\nawait api.findRoles({ query: { limit: 100 } });\n';
  assert.deepEqual(
    listReadProblems(source).map((p) => [p.line, p.kind]),
    [[2, 'fixed-limit']],
  );
});

test('a note within reach above says what keeps it small; one out of reach does not', () => {
  const near = [
    '// Bounded: at most one approval is pending, so the first answers',
    'const query = {',
    "  status: 'pending',",
    '  limit: 1,',
    '};',
  ].join('\n');
  assert.deepEqual(kinds(near), []);
  const far = [
    '// Bounded: at most one approval is pending',
    '',
    '',
    '',
    '',
    'f({ limit: 1 });',
  ].join('\n');
  assert.deepEqual(kinds(far), ['fixed-limit']);
});

test('a note that names no reason is not a reason', () => {
  assert.deepEqual(kinds('// Bounded: small\nf({ limit: 3 });'), ['fixed-limit']);
});

test('a limit from a constant or a caller is not fixed, and a comment is not code', () => {
  assert.deepEqual(kinds('f({ limit: PAGE_MAX });\nf({ limit });\n// e.g. { limit: 100 }\n'), []);
});

test('slicing a page or an offset in the browser is reported, other slices are not', () => {
  assert.deepEqual(kinds('rows.slice((page - 1) * pageSize, page * pageSize)'), ['browser-paging']);
  assert.deepEqual(kinds('rows.slice((current - 1) * pageSize, current * pageSize)'), [
    'browser-paging',
  ]);
  assert.deepEqual(kinds('rows.slice(offset, offset + 20)'), ['browser-paging']);
  assert.deepEqual(kinds('text.slice(0, 40)\nslug.slice(-12)\nf(name.slice(1), page)'), []);
});
