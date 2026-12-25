/**
 * The fields of `next` that differ from `saved`. An edit form saves these
 * alone, so a field left alone never puts back what someone else saved while
 * the form was open. For flat values: a field compares by `Object.is`.
 */
export function changedFields<T extends object>(saved: T, next: T): Partial<T> {
  const changes: Partial<T> = {};
  for (const field of Object.keys(next) as (keyof T)[]) {
    if (!Object.is(next[field], saved[field])) changes[field] = next[field];
  }
  return changes;
}
