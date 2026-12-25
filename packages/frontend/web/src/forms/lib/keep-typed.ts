/**
 * `resetOptions` for an edit form bound to a live record (`values`): when the
 * record changes under it, the fields nobody edited follow, and what was typed
 * stays, still marked as edited and with what was said about it. A field set
 * from code counts as typed only with `shouldDirty`.
 */
export const KEEP_TYPED = {
  keepDirtyValues: true,
  keepDirty: true,
  keepErrors: true,
  keepIsSubmitted: true,
} as const;

/**
 * For such a form's own `reset(values, …)`, on Cancel and on what a save
 * answered: every field takes `values`. `reset` alone takes `resetOptions`
 * too, and would keep what was typed.
 */
export const DROP_TYPED = {
  keepDirtyValues: false,
  keepDirty: false,
  keepErrors: false,
  keepIsSubmitted: false,
} as const;
