/**
 * TanStack Query's `structuralSharing` for data made of entity classes.
 *
 * The query client's default sharing (`replaceEqualDeep`) keeps an unchanged
 * value's identity across a refetch, but only for plain objects and arrays.
 * Every entity in the frontend packages is a class (`UserEntity`,
 * `OrganizationMemberEntity`), and every `Date` in one is a
 * new object, so by default each refetch — a window refocus, an invalidation,
 * a poll — hands every reader a new object for every row, and every memo and
 * every compiler-cached cell keyed on one misses: a table re-renders all of its
 * rows for rows that had not changed.
 *
 * This is the same walk, extended to what the entities are made of: a class
 * instance is compared field by field when both sides share a prototype, and a
 * `Date` by its time. What is equal keeps the previous reference. An entity
 * that changed is taken whole: one that differs in one field is the new
 * instance, none of its fields shared with the old one. The arrays and plain
 * objects around it are rebuilt — so a list, or a page (`{ data, meta }`),
 * where one session moved on hands back a new container holding that session's
 * new object and the same objects for every other row.
 *
 * It only walks records. A `Map`, a `Set`, a typed array or a `Blob` holds its
 * contents where an own-key walk cannot see them, so two different ones would
 * compare equal; those are always taken as changed. It is not the client's
 * default: a query hook that returns entities reaches it through
 * `useEntityQuery`, which applies it.
 */
export function shareEntities<T>(previous: unknown, next: T): T {
  return share(previous, next) as T;
}

function share(previous: unknown, next: unknown): unknown {
  if (Object.is(previous, next)) return previous;

  if (previous instanceof Date && next instanceof Date) {
    return previous.getTime() === next.getTime() ? previous : next;
  }

  if (Array.isArray(previous) && Array.isArray(next)) {
    let same = previous.length === next.length;
    const shared = next.map((item, index) => {
      const kept = share(previous[index], item);
      if (kept !== previous[index]) same = false;
      return kept;
    });
    return same ? previous : shared;
  }

  if (!isRecord(previous) || !isRecord(next)) return next;
  if (Object.getPrototypeOf(previous) !== Object.getPrototypeOf(next)) return next;

  const keys = Object.keys(next);
  if (keys.length !== Object.keys(previous).length) return next;

  let same = true;
  const shared: Record<string, unknown> = {};
  for (const key of keys) {
    if (!Object.hasOwn(previous, key)) return next;
    shared[key] = share(previous[key], next[key]);
    if (shared[key] !== previous[key]) same = false;
  }
  if (same) return previous;
  // A class instance is not rebuilt from shared parts: it is either the old one
  // or the new one. A plain object (a page's `{ data, meta }`) is, as an array
  // is, which is what keeps the unchanged rows around a changed one.
  return isPlain(next) ? Object.assign(Object.create(Object.getPrototypeOf(next)), shared) : next;
}

/** An object literal: no class of its own whose constructor a rebuilt copy would skip. */
function isPlain(value: object): boolean {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/** An object whose own enumerable fields are its whole state. */
function isRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  if (value instanceof Map || value instanceof Set || value instanceof WeakMap) return false;
  if (value instanceof WeakSet || value instanceof RegExp || value instanceof Date) return false;
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return false;
  if (typeof Blob !== 'undefined' && value instanceof Blob) return false;
  return true;
}
