import type { DataSource } from 'typeorm';
import { type BootedApp, bootApp, signUp } from './booted-app';

/**
 * Two things about Better Auth's own routes only the running API shows:
 *
 * - its rate limit, the only one in front of `/api/auth/*`, keys on the
 *   address `TRUST_PROXY` trusts (`auth-client-ip.util.ts`). It used to key on
 *   `X-Forwarded-For` as the client sent it, so a new header per request
 *   opened a new bucket and password guesses were unlimited;
 * - an `admin` cannot promote itself to `superadmin` (`admin-roles.util.ts`).
 */
describe('Better Auth routes (integration)', () => {
  let booted: BootedApp;
  let baseUrl: string;
  let dataSource: DataSource;

  beforeAll(async () => {
    booted = await bootApp({
      // Off under NODE_ENV=test unless asked for; read when Better Auth's
      // configuration is imported, which `bootApp` does after setting it.
      AUTH_RATE_LIMIT_ENABLED: 'true',
      // No proxy in front, as here: the bucket is the socket's address.
      TRUST_PROXY: '0',
    });
    ({ baseUrl, dataSource } = booted);
  }, 180000);

  afterAll(() => booted?.stop());

  const password = 'Integration-test-password-1';

  /** A fresh session, so the platform role the admin plugin checks is read after the update. */
  async function signedInWithRole(role: string): Promise<{ id: string; token: string }> {
    const account = await signUp(baseUrl, role, password);
    await dataSource.query(`UPDATE "user" SET "role" = $1 WHERE "id" = $2`, [role, account.id]);
    const response = await fetch(`${baseUrl}/api/auth/sign-in/email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: account.email, password }),
    });
    expect(response.ok).toBe(true);
    return { id: account.id, token: response.headers.get('set-auth-token') ?? '' };
  }

  describe('the rate limit', () => {
    const signInFrom = (forwardedFor: string) =>
      fetch(`${baseUrl}/api/auth/sign-in/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-forwarded-for': forwardedFor },
        body: JSON.stringify({ email: 'nobody@example.com', password: 'not-the-password-1' }),
      });

    it('with TRUST_PROXY=0, counts two sign-ins with different X-Forwarded-For in one bucket', async () => {
      await dataSource.query(`DELETE FROM "rateLimit" WHERE "key" LIKE '%|/sign-in/email'`);

      await signInFrom('203.0.113.1');
      await signInFrom('203.0.113.2');

      const buckets: { key: string; count: number }[] = await dataSource.query(
        `SELECT "key", "count" FROM "rateLimit" WHERE "key" LIKE '%|/sign-in/email'`,
      );
      expect(buckets).toHaveLength(1);
      expect(buckets[0].key).not.toContain('203.0.113.');
      expect(Number(buckets[0].count)).toBe(2);
    });
  });

  describe('the admin plugin’s platform roles', () => {
    const setRole = (token: string, userId: string, role: string) =>
      fetch(`${baseUrl}/api/auth/admin/set-role`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ userId, role }),
      });
    const roleOf = async (userId: string) =>
      (await dataSource.query(`SELECT "role" FROM "user" WHERE "id" = $1`, [userId]))[0].role;

    // Regression: Better Auth's built-in `admin` holds `set-role`, so an admin
    // could make itself `superadmin` and take `impersonate-admins` with it.
    it('refuse an admin promoting itself to superadmin', async () => {
      const admin = await signedInWithRole('admin');

      expect((await setRole(admin.token, admin.id, 'superadmin')).status).toBe(403);
      expect(await roleOf(admin.id)).toBe('admin');
    });

    it('leave setting a role to a superadmin', async () => {
      const superadmin = await signedInWithRole('superadmin');
      const target = await signUp(baseUrl, 'promoted', password);

      expect((await setRole(superadmin.token, target.id, 'admin')).status).toBe(200);
      expect(await roleOf(target.id)).toBe('admin');
    });
  });
});
