/**
 * Better Auth's organization-plugin routes that write the roster, invitations
 * or workspaces, closed to HTTP clients (`disabledPaths`: they answer 404).
 *
 * Each one changes who belongs to an organization, or in what role, without
 * the application role that goes with it: Better Auth's own `remove-member`
 * leaves the removed member's `owner` row in `user_role`, `update-member-role`
 * leaves a demoted admin's, `accept-invitation` grants none, `create` grants
 * no role and no default workspace. The façade (`/v1/organizations/…`,
 * `/v1/invitations/…`, `/v1/workspaces/…`) is the one door, through
 * `MembershipAccessPolicy`; its gateways call `auth.api.*`, which runs the
 * endpoint directly and never meets `disabledPaths` (Better Auth checks it in
 * its router's `onRequest` only). The apps reach organizations through the
 * generated API client and call none of these.
 *
 * Kept open, because they write nothing a role depends on: the reads (`list`,
 * `get-organization`, `get-full-organization`, `list-members`,
 * `get-active-member`, `get-active-member-role`, `get-invitation`,
 * `list-invitations`, `list-user-invitations`, `list-teams`,
 * `list-user-teams`, `list-team-members`), the questions asked with a POST
 * (`check-slug`, `has-permission`) and the session's own selection
 * (`set-active`, `set-active-team`, which Better Auth checks against
 * membership). The role routes (`create-role` and the rest) are not mounted:
 * dynamic access control is off.
 *
 * `__tests__/closed-auth-paths.spec.ts` reads the plugin's own endpoints, so a
 * Better Auth release that adds a write route fails it until someone decides
 * which side it is on.
 */
export const CLOSED_ORGANIZATION_PATHS = [
  // Organizations: the façade's create grants the `owner` role and the default
  // workspace; update and delete are its own slices too.
  '/organization/create',
  '/organization/update',
  '/organization/delete',
  // The roster.
  '/organization/remove-member',
  '/organization/update-member-role',
  '/organization/leave',
  // Invitations.
  '/organization/invite-member',
  '/organization/accept-invitation',
  '/organization/reject-invitation',
  '/organization/cancel-invitation',
  // Workspaces, which Better Auth calls teams.
  '/organization/create-team',
  '/organization/update-team',
  '/organization/remove-team',
  '/organization/add-team-member',
  '/organization/remove-team-member',
] as const;
