---
"@flama/api": minor
"@flama/shared": minor
"@flama/api-client": patch
---

A role's deny whose conditions cannot be evaluated is no longer ignored. The permission engine silently skips conditions it does not support, so a deny written with `$or` denied nothing.

Creating or editing a role now refuses such conditions with `VALIDATION_FAILED`, naming where each is. The only placeholders a role may hold are `${user.id}`, `${user.role}`, `${activeOrganizationId}` and `${activeTeamId}`, the ones the API resolves. A rule already stored with anything else fails closed: an allow grants nothing, and a deny applies to every record of its subject, until the role is corrected.
