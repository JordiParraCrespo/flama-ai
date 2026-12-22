/**
 * How a client reads a list that grows, checked: the API pages it, and the
 * client asks for a page of it, never a fixed slice of it.
 *
 *  - `fixed-limit`: a `limit: <number>` sent to the API caps the list at that
 *    number and hides the rest, unless something keeps the list that small or
 *    the read pages on past it. A `// Bounded: <why>` line just above says
 *    which (one pending request, three shown with the rest counted, a cursor
 *    loop).
 *  - `browser-paging`: `.slice()` over a page or an offset is a pager drawn in
 *    the browser over a list the API sent whole. The API answers the page and
 *    the total (`.agents/rules/frontend-ui.md`, "A table's query lives in the
 *    URL").
 *
 * Why: a picker fed `{ limit: 100 }` cannot reach the 101st record, and a
 * pager over a list the API cut short looks complete. Both look right with the
 * ten rows a local database holds.
 *
 * It reads one line at a time: a limit held in a constant, or a slice broken
 * over several lines, passes. A tripwire on the shape that recurs, not a proof.
 *
 * Pure: takes a file's source, answers `{ line, kind, message }` per problem.
 */

const FIXED_LIMIT = /\blimit:\s*\d+\b/;
/** The arguments of a `.slice(`, one level of parentheses deep, naming a page. */
const BROWSER_PAGING =
  /\.slice\((?:[^()]|\([^()]*\))*\(?[^()]*\b(?:page|offset|pageIndex|pageSize|perPage)\w*\b/i;
/** The note that answers either rule: what keeps the list small, or why this is not paging. */
const NOTE = /\/\/\s*Bounded:\s*(.*)$/;
/** How far above a line its note may sit (a doc comment, a constant's name). */
const NOTE_REACH = 3;

/** The note within reach above `index` (or on its own line), with its reason. */
function noteAbove(lines, index) {
  for (let i = index; i >= Math.max(0, index - NOTE_REACH); i--) {
    const match = NOTE.exec(lines[i]);
    if (match) return match[1].trim();
  }
  return null;
}

export function listReadProblems(source) {
  const lines = source.split('\n');
  const problems = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) continue;
    const kind = FIXED_LIMIT.test(line)
      ? 'fixed-limit'
      : BROWSER_PAGING.test(line)
        ? 'browser-paging'
        : null;
    if (!kind) continue;
    const reason = noteAbove(lines, i);
    if (reason !== null && reason.length >= 12) continue;
    problems.push({
      line: i + 1,
      kind,
      message:
        reason !== null
          ? `\`// Bounded: ${reason}\` names no reason; say what keeps the list small`
          : kind === 'fixed-limit'
            ? 'a fixed `limit` caps the list and hides the rest. Page on past it (a cursor or Load more) or search on the API, or say on a `// Bounded: <why>` line above what keeps it this small'
            : '`.slice()` over a page or an offset pages in the browser a list the API sent whole. Ask the API for the page and its total, or say on a `// Bounded: <why>` line above why this is not paging',
    });
  }
  return problems;
}
