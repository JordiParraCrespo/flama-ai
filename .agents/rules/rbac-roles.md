---
paths:
  - "apps/api/**/*"
  - "packages/shared/**/*"
---

# Roles & Authorization (RBAC) Rules

> **The kernel.** Row-level authorization lives in `@flama/backend-authz`
> (`packages/backend/authz`) — the resource registry, `AccessScope`, the SQL
> predicate generator, the scoped repository base and the containment checks.
> Read its README before adding a resource; the two-step recipe there
> (`defineResource` + `ScopedRepositoryBase`) is the whole interface, worked
> through there on an example resource.
>
> Three rules that are easy to break and hard to notice:
>
> - **Every route declares its intent.** `@CheckPolicies` for a capability, or
>   `@NoPolicy('reason')` for a deliberate exemption. `PoliciesGuard` rejects a
>   route that declares neither, and `route-policy-coverage.spec.ts` fails the
>   build.
> - **Never cache structural scope.** Team membership is written by Better Auth
>   outside any application transaction, so nothing invalidates it. Role *rules*
>   are cached on `organization.roleVersion`, bumped in the same transaction as
>   the write.
> - **Nobody grants what they do not hold.** `RoleGrantPolicy` enforces it on
>   role writes and assignments; `canGrantScope` on access grants. Role
>   containment respects conditions: a rule someone holds only for their
>   organization (`{ organizationId: '${activeOrganizationId}' }`) lets them
>   grant that rule or a narrower one, never the unconditioned rule or another
>   organization's id. A type-level `ability.can(action, subject)` is not a
>   containment check.

Authorization is **database-backed and admin-managed** (dynamic RBAC). Roles and
their permissions live in the `role` table (not in code); a user's effective
permissions are the **union of every role assigned to them** via the `user_role`
join. CASL turns those permissions into an ability that guards check.

Do **not** reintroduce a hardcoded role→permission switch. The legacy
`defineAbilitiesFor(role)` helper remains only as a fallback/ frontend
convenience — application authorization goes through the database.

## Where things live

| Concern                             | Location                                                                                    |
| ----------------------------------- | ------------------------------------------------------------------------------------------- |
| Permission/ability building (CASL)  | `packages/shared/src/permissions` (`defineAbilitiesFromPermissions`)                        |
| Role Zod schemas                    | `packages/shared/src/schemas/role.schema.ts`                                                |
| Roles module (aggregate, use cases) | `apps/api/src/roles/`                                                                       |
| Effective-ability resolution        | `apps/api/src/auth/application/ability.port.ts` (port), `roles/application/ability.factory.ts` |
| Route guard + policy decorator      | `apps/api/src/auth/guards/policies.guard.ts`, `auth/decorators/check-policies.decorator.ts` |

## Data model

- **`RoleEntity`** (aggregate) — `name` (unique, immutable), `description`,
  `isSystem`, and `permissions: Permission[]` (a value object), persisted as a
  `jsonb` column on the `role` table.
- **`user_role`** — many-to-many join (`userId`, `roleId`); a user may hold
  several roles.
- **System roles** (`admin`, `user`) are seeded by the migration and **cannot be
  deleted or renamed** (`isSystem = true`). Their permissions can still be edited.
- `Role` (in `@flama/shared`) is a plain `string` — role names are dynamic.

## Permission shape

A permission is a CASL rule (`PermissionDefinition` in `@flama/shared`):

```ts
interface PermissionDefinition {
  action: string; // free-form, e.g. 'read' | 'create' | 'manage'
  subject: string; // free-form, e.g. 'User' | 'Article' | 'all'
  conditions?: Record<string, unknown>; // resource scoping (see below)
  fields?: string[]; // restrict to specific attributes
  inverted?: boolean; // turns the rule into a `cannot`
  reason?: string;
}
```

`action`/`subject` are **free-form strings** so admins can author permissions for
any resource. The well-known values live in `KNOWN_ACTIONS` / `KNOWN_SUBJECTS`
(convenience only — they do not constrain what can be stored). `manage` is CASL's
wildcard action; `all` is its wildcard subject (admins get `manage all`).

## Protecting an endpoint

Add the guards and a policy. The guard resolves the caller's ability from their
roles and checks the rule:

```ts
@UseGuards(ApiAuthGuard, PoliciesGuard)
@Controller("articles")
export class PublishArticleHttpController {
  @Post(":id/publish")
  @Version("1")
  @CheckPolicies({ action: "update", subject: "Article" })
  async publish(/* ... */) {}
}
```

- `ApiAuthGuard` authenticates a session cookie or a scoped credential
  and populates `request.user` / `request.session`.
- `PoliciesGuard` asks for the ability through the `AbilityPort` (the `ABILITY`
  token in `auth.di-tokens.ts`, bound by `RolesModule` to `AbilityFactory`),
  handing it `{ user, session }` — never the request — for the organization the
  route names (`@OrganizationScoped`) or else the session's active one. It
  checks every `@CheckPolicies` rule and attaches the ability to
  `request.ability`. The ability is memoized per request **per organization**:
  a later caller in the same request (`AccessScopeInterceptor`) that resolves
  the same organization reuses it, one that resolves another builds its own.
- **No `@CheckPolicies` ⇒ rejected.** A route that declares neither
  `@CheckPolicies` nor `@NoPolicy('reason')` fails closed with
  `AUTHZ_002` (`ROUTE_HAS_NO_POLICY`, a 500: a programming error), and `route-policy-coverage.spec.ts` fails the build.
  A route any authenticated caller may reach (e.g. `GET /users/me`) says so
  with `@NoPolicy('reason')`.
- Anything else that needs an ability — a handler checking what a caller may
  grant, a query serving effective permissions — injects `ABILITY` too
  (`createForUser` / `permissionsForUser`). `RolesModule` exports the token,
  not `AbilityFactory`.

### An endpoint a client gates a destination on declares its rules once

Some endpoints are the thing a client hides a link behind — members, roles.
Their `@CheckPolicies` is declared once, in
`ENDPOINT_POLICIES` (`packages/shared/src/permissions/endpoint-policies.ts`),
and asserted by `apps/api/src/auth/__tests__/endpoint-policies.spec.ts`: it
checks the handler exists, that it is mounted at the path the catalog names,
and that its `@CheckPolicies` is exactly the rule list there. Change the policy
on one of those handlers and the test fails until the catalog says the same
thing — which is the point: a policy added to a controller would otherwise
leave a client offering a link that could only answer 403, and nothing in the
build would notice. `GET /users/me/permissions` serves the caller's effective
rules so the client can apply the same catalog.

The catalog is keyed by **endpoint**, and holds no client's route paths: a URL
belongs to the app that mounts it, and the web, control-plane and mobile apps
reach these handlers under different names. A nav row that gates on one of
these reads `ENDPOINT_POLICIES[<endpoint>]` where the row is declared.

If an endpoint's data moves to a different handler, move its entry in
`HANDLERS` there too. The test is only as honest as the handler it is pointed
at.

### Resource scoping (own-resource checks)

The guard only checks **action + subject** (type level) — it does not see the
concrete entity. For "only your own X" rules, store a condition with a
`${...}` placeholder and enforce it in the handler against the loaded entity:

```ts
// permission stored on a role:
{ action: 'update', subject: 'Article', conditions: { authorId: '${user.id}' } }

// in the handler, using the ability the guard attached:
import { subject } from '@casl/ability';
if (!request.ability.can('update', subject('Article', article))) {
  throw new ForbiddenException();
}
```

`${user.id}` is interpolated from the authenticated principal when the ability
is built. The principal is only `{ id, role }` (`AbilityPrincipal`), so no other
`user.*` path resolves.

CASL evaluates a fixed list of operators and answers "no match" to the rest,
silently: a deny written with `$or` denied nothing. So:

- **A role write refuses what the engine cannot evaluate** (`permissionInputSchema`,
  over `permissions/conditions.ts`): a compound operator (`$or`, `$and`, `$nor`,
  `$not`), an unknown one, one with the wrong kind of value, a nested object (use
  a dotted path), and any placeholder but `${user.id}`, `${user.role}`,
  `${activeOrganizationId}` and `${activeTeamId}`, the four every ability the API
  builds resolves. An alternative is a second rule. The API passes an ability no
  `scope`, so a project that wants `${scope.*}` in a stored role passes one in
  `AbilityFactory` and adds the paths to `ROLE_CONDITION_PLACEHOLDERS`.
- **A stored rule that cannot be evaluated fails closed**: an allow grants
  nothing, a deny denies its whole action and subject (its `fields`, when it
  names some). `permissionSchema` still reads one, so it can be corrected.
- A new operator goes in the list in `conditions.ts` only with a case in
  `conditions.spec.ts`, which runs each against the real engine.

## Adding a new protected resource

1. Pick a `subject` string (e.g. `'Invoice'`) and annotate the endpoints with
   `@CheckPolicies({ action, subject })`.
2. Optionally add it to `KNOWN_SUBJECTS` in `@flama/shared` for discoverability.
3. Grant access by adding permissions to a role through the API — **no code
   change is needed to authorize a role**. Admins (`manage all`) pass by default.

## Managing roles & assignments (admin-only API)

| Method & path                   | Purpose                                    |
| ------------------------------- | ------------------------------------------ |
| `POST /v1/roles`                | Create a custom role in the active organization (`ROLE_008` without one; a platform admin with none creates a global role) |
| `GET /v1/roles`                 | List roles (paginated, `?search=`)         |
| `GET /v1/roles/:id`             | Get a role                                 |
| `PATCH /v1/roles/:id`           | Update description and/or permissions      |
| `PUT /v1/roles/:id/permissions` | Replace a role's permission set (granular) |
| `DELETE /v1/roles/:id`          | Delete a custom role (system roles 403)    |
| `GET /v1/users/:userId/roles`   | List a user's assigned roles               |
| `PUT /v1/users/:userId/roles`   | Replace a user's assigned roles            |

Role endpoints are gated by `Role` policies (`create`/`read`/`update`/`delete`);
assignment endpoints by `manage User`. New sign-ups are assigned the default
`user` role; the migration seeds the system roles and backfills existing users
from the legacy `user.role` column.

## Wiring notes

- `RolesModule` is `@Global` so its `ABILITY` binding (needed by
  `PoliciesGuard` in every feature module) and the repository ports are
  available app-wide without circular module imports. It exports the token
  only; no other module imports `roles/application/ability.factory.ts`, and
  `pnpm arch` (`no-cross-module-internals`) fails one that does.
- The roles module follows the standard DDD-Hexagon layout
  (`nestjs-architecture.md`); permission editing goes through domain methods
  (`RoleEntity.replacePermissions`), never by mutating ORM records directly.
- A role is changed inside `RoleRepositoryPort.edit(id, change)`, which applies
  the change to the locked row; there is no `save`, because a copy loaded
  earlier would write back a permission revoked meanwhile. A write that
  **replaces** a person's assignments locks their `user` row first
  (`lockAssignmentsOf`): two replacements that each delete what they see and
  insert their own leave both sets.
- After changing role/assignment endpoints, run `pnpm generate:api-client` and
  add a changeset.

## Organizations, workspaces & super-admin (Better Auth plugins)

> Optional: the `organizations` feature in `scripts/starter/features.json`.
> Without it every role assignment is global; the super-admin half below
> still applies.

Multi-tenancy and super-admin are provided by Better Auth's **`admin`** and
**`organization`** plugins, configured in `apps/api/src/auth/infrastructure/better-auth.config.ts`. Their
endpoints live under `/api/auth/*` (not NestJS controllers). The organization
plugin's writes (roster, invitations, workspaces, organization
create/update/delete) are closed to HTTP clients (`disabledPaths`, listed in
`auth/infrastructure/closed-auth-paths.util.ts`): they change the roster
without the application role, so clients go through the `/v1` façade, whose
gateways call `auth.api.*`, which `disabledPaths` does not touch. A new write
route Better Auth ships is added to that list (`closed-auth-paths.spec.ts`
fails until it is). The admin plugin's routes and the organization reads stay
open to the `adminClient()` / `organizationClient()` client plugins.

- **Super-admin** — the `admin` plugin (`adminRoles: ['superadmin','admin']`)
  gates `/api/auth/admin/*` (list/ban/impersonate/set-role) by the user's `role`
  column. `set-role` (and a `role` on create or update) is the `superadmin`'s
  alone: an `admin` holding it could make itself one (`admin-roles.util.ts`).
  A `superadmin` system role is seeded; `BETTER_AUTH_ADMIN_USER_IDS`
  bootstraps break-glass super admins by id. This is **separate** from CASL: CASL
  still governs the app's own REST routes.
- **An `admin` never touches a superadmin** — a superadmin is an account whose
  `user.role` names `superadmin`, or one `BETTER_AUTH_ADMIN_USER_IDS` names.
  Permissions say what a caller may do, never to whom, so each door asks
  (`auth/domain/superadmin-protection.policy.ts` is the rule):
  - `/api/auth/admin/*` and `auth.api.*`: `protectSuperadmins` wraps the admin
    plugin and refuses with `SUPERADMIN_PROTECTED`. It finds the account by
    `userId` or `sessionToken` in the body; `superadmin-guard.util.spec.ts`
    fails when a Better Auth upgrade names it another way. It also refuses an
    account id sent in `data` (`ACCOUNT_ID_NOT_SETTABLE`): a deleted
    break-glass id would otherwise be free to take.
  - A command that writes to somebody else's account takes the caller as
    `actorId` and asks `AccountChangePort` (`ACCOUNT_CHANGE`, exported by
    `UsersModule`) before it writes: `USER_005`.
  - The global `superadmin` role is edited by a superadmin only
    (`RoleGrantPolicy.assertCanModify`, `ROLE_009`).
- **Two role stores, kept in sync** — the admin plugin's `set-role` writes the
  single `user.role` column; the app's dynamic RBAC lives in the `user_role`
  join. `AbilityFactory` builds the CASL ability from the **union** of both (the
  join roles _and_ the `user.role` column's role), so an admin-plugin promotion
  flows into CASL and vice-versa. A superadmin is the exception: their ability
  comes from the global `superadmin` role alone, because a deny beats every allow
  and an `admin` may edit the roles everybody holds. Fine-grained per-role permissions still come
  from `user_role` (assign via `PUT /v1/users/:userId/roles`); `user.role` is a
  single system-role name for admin-plugin gating.
- **Organizations / members / invitations** — the `organization` plugin owns the
  `organization`, `member`, `invitation` tables. **Sign-up provisions nothing**:
  a new account belongs to no organization until it creates one or an
  invitation puts it in one, and the session's `activeOrganizationId` /
  `activeTeamId` stay null until then (the web app sends such an account to
  onboarding, where it creates its first workspace). The default `user` role
  can *read* the organizations it belongs to and *create* one. Both paths that
  create a membership write the org-scoped application role — the tenant
  `owner` system role for a Better Auth owner/admin, `user` for a member
  in the same breath — `AcceptInvitationCommandHandler` for a workspace someone
  joins, `CreateOrganizationCommandHandler` for one the caller makes (which also
  provisions the "General" workspace) — so "you are a member" and "you may work
  here" are never set separately. `owner` grants organization resources only
  (Organization/Member/Invitation/Workspace/Role, conditioned on
  `${activeOrganizationId}`) and never `manage all` or `User`: assigned
  org-scoped, a `manage all` role is unioned into the ability whenever that
  organization is active, and every non-tenant route that checks only
  action + subject (`DELETE /users/:id`) would open to
  whoever created a workspace. `RoleGrantPolicy.assertCanModify` is the
  row-level half for roles — a global role never matches the owner's
  conditioned `manage Role`, so tenants cannot edit the platform's roles. Provisioning behind the account's back is
  what made a self-service sign-up the owner of an organization it had no
  permission to read. Invitation emails go through the BullMQ email queue
  (`EmailService.sendInvitation`).
- **First-class REST façade** — `apps/api/src/organizations/` exposes the
  plugin's operations as typed, Swagger-documented, CASL-guarded endpoints
  (`/v1/organizations`, `/v1/organizations/:id/members`,
  `/v1/organizations/:id/invitations` + `/v1/invitations`, `/v1/workspaces`) so
  they land in the generated `@flama/api-client`. It is a **delegating
  façade**: it calls `auth.api.*` (via `auth/infrastructure/better-auth.util.ts`
  — `betterAuthHeaders` + `invokeBetterAuth`) rather than writing the tables,
  so Better Auth stays the single source of truth. There is no app-owned
  aggregate, but the module contract still applies: a port per plugin part
  plus a gateway in `infrastructure/` (`organization-auth`, `invitation-auth`,
  `workspace-auth`), one use-case slice per operation, and
  `application/membership-access.policy.ts` for the one rule the app adds —
  the org-scoped application role that goes with a membership.
- **Workspaces = teams** — modelled on the org plugin's teams feature
  (`team` / `teamMember`).
- **Org-scoped CASL** — `PoliciesGuard` builds the ability for the route's
  organization or else `session.activeOrganizationId`, through
  `AbilityPort.forRequest`. Scope tenant
  resources with a condition placeholder:
  `{ action: 'read', subject: 'Article', conditions: { organizationId: '${activeOrganizationId}' } }`,
  then enforce per-row in the handler via `request.ability.can('read', subject('Article', row))`.
- **Lockout protection** — a system role that grants `manage all` cannot have
  that rule removed (`RoleErrors.ADMIN_LOCKOUT`, enforced in the update-role
  command handlers via `RoleEntity.grantsFullAccess`).
