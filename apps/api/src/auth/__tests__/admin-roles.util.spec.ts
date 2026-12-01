import type { defaultStatements } from 'better-auth/plugins/admin/access';
import { describe, expect, it } from 'vitest';
import { adminPluginRoles } from '../infrastructure/admin-roles.util';

/**
 * The platform roles Better Auth's admin plugin checks `/api/auth/admin/*`
 * against. Regression: `admin` was Better Auth's built-in role, which holds
 * `set-role`, so an admin could promote itself to `superadmin` and take
 * `impersonate-admins` with it.
 */
describe('adminPluginRoles', () => {
  type UserPermission = (typeof defaultStatements.user)[number];
  const may = (role: keyof typeof adminPluginRoles, permission: UserPermission) =>
    adminPluginRoles[role].authorize({ user: [permission] }).success;

  it('leaves setting a platform role to the superadmin', () => {
    expect(may('admin', 'set-role')).toBe(false);
    expect(may('superadmin', 'set-role')).toBe(true);
  });

  it('keeps the rest of Better Auth’s admin rights on admin', () => {
    for (const permission of [
      'list',
      'ban',
      'impersonate',
      'set-password',
      'get',
      'update',
    ] as const) {
      expect({ permission, allowed: may('admin', permission) }).toEqual({
        permission,
        allowed: true,
      });
    }
    expect(may('admin', 'impersonate-admins')).toBe(false);
  });

  it('gives the superadmin every statement Better Auth defines', () => {
    for (const permission of ['impersonate-admins', 'set-email', 'delete', 'create'] as const) {
      expect({ permission, allowed: may('superadmin', permission) }).toEqual({
        permission,
        allowed: true,
      });
    }
  });

  it('gives a plain user none', () => {
    expect(may('user', 'list')).toBe(false);
  });
});
