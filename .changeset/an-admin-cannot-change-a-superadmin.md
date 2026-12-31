---
"@flama/api": minor
"@flama/api-client": patch
"@flama/translations": patch
---

An `admin` can no longer act on a superadmin. It could set a superadmin's password, or read their session tokens, and sign in with the rights kept from an `admin`; it could also delete, ban or rename them, and end their sessions.

- `/api/auth/admin/*` refuses an `admin` every call that names a superadmin's account with 403 `SUPERADMIN_PROTECTED`, and `PATCH` and `DELETE /v1/users/{id}` and `PUT /v1/users/{id}/roles` with `USER_005`. A superadmin is an account whose `role` names `superadmin`, or one listed in `BETTER_AUTH_ADMIN_USER_IDS`.
- What a superadmin may do comes from the global `superadmin` role alone, and only a superadmin edits that role (`ROLE_009`). A rule that denies beats every allow, so an `admin` could take the API from every superadmin by adding one to a role they hold. A permission a project gave superadmins through another role no longer counts; `manage all` covers it.
- `create-user` and `update-user` refuse an account id sent in `data` with 400 `ACCOUNT_ID_NOT_SETTABLE`. An `admin` could make an account under the id of a deleted superadmin that `BETTER_AUTH_ADMIN_USER_IDS` still named, and so become one.
- `UpdateUserCommand`, `DeleteUserCommand` and `AssignUserRolesCommand` take the caller as `actorId`, which is required: `null` says there is none, as for an internal caller. A command of a project's own that writes to somebody else's account asks `AccountChangePort` (`ACCOUNT_CHANGE`, exported by `UsersModule`).
