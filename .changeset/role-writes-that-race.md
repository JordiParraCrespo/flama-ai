---
"@flama/api": patch
---

Role writes that race no longer undo each other.

- Editing a role's description and its permissions at once keeps both. A description saved over a stale copy could hand back a permission that had just been revoked, and an edit racing a deletion recreated the role; it now answers `ROLE_001`.
- Two replacements of a person's roles at once leave the later one's roles, not both sets, and no longer fail on a role they share.
- Two creates of one role name at once answer `201` and `409 ROLE_002`, not `201` and `500`.
- Two deletions of one role at once announce it once.

`RoleRepositoryPort` has `edit(id, change)` in place of `save`: it applies the change to the locked row.
