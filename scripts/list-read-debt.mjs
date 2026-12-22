/**
 * The list reads `list-reads.mjs` reports that are known and still owed: the
 * file, the kind, and why the rest of the list cannot be reached yet. The
 * starter owes none; a plugin brings its own.
 *
 * One entry excuses one problem, so a file with two needs two. An entry with
 * no reason fails, and so does one that stops matching: the list cannot
 * outlive the debt it describes.
 */
export const LIST_READ_DEBT = [
  // flama:plugins list-read-debt
];
