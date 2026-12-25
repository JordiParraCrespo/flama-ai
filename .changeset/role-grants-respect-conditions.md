---
"@flama/api": minor
"@flama/backend-authz": minor
"@flama/shared": minor
"@flama/api-client": patch
---

Role grants respect conditions. An organization owner, who holds `manage Member` for their own organization only, could write the rule onto a role with no condition, or with another organization's id.

- `@flama/backend-authz`: `ungrantablePermissions` and `canGrant` take the context the actor's ability was built with, and check that each requested rule is contained in one of the actor's, conditions included. `describePermission` shows a rule's conditions.
- `@flama/shared`: new `interpolatePermissionConditions`, which resolves a stored rule's `${...}` placeholders the way the ability builder does.
- `@flama/api`: creating a role, replacing its permissions and assigning it refuse a wider rule with `ROLE_005`, and the detail says whether the caller lacks it or holds it only more narrowly. `grantable` in `GET /v1/authz/catalog` lists only rules the caller may grant without conditions, so an organization owner no longer sees there what they hold for their organization only.
