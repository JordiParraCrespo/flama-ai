import { adminAc, defaultAc, defaultStatements, userAc } from 'better-auth/plugins/admin/access';

/**
 * Access-control roles for Better Auth's admin plugin, derived from Better
 * Auth's own so a permission it adds reaches them. Every name listed in
 * `adminRoles` must be defined here; `user` is the built-in role. The two
 * local decisions:
 *
 * - `superadmin` holds every admin statement, `impersonate-admins` and
 *   `set-email` included.
 * - `admin` is Better Auth's `adminAc` without `set-role`. With it an `admin`
 *   could make itself `superadmin` (`/admin/set-role`, or a `role` on
 *   create-user or update-user, which Better Auth checks against the same
 *   permission), and so take every right kept from it. Who holds which
 *   platform role is the `superadmin`'s call alone.
 */
export const adminPluginRoles = {
  superadmin: defaultAc.newRole(defaultStatements),
  admin: defaultAc.newRole({
    ...adminAc.statements,
    user: adminAc.statements.user.filter((permission) => permission !== 'set-role'),
  }),
  user: userAc,
};
