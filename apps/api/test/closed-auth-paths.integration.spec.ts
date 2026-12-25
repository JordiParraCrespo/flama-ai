import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { CLOSED_ORGANIZATION_PATHS } from '../src/auth/infrastructure/closed-auth-paths.util';
import { type BootedApp, bootApp, signUp } from './booted-app';

/**
 * Better Auth's own organization write routes, through the running API: closed
 * to clients (`closed-auth-paths.util.ts`), because each changes the roster
 * without the application role that goes with it — a member removed or
 * demoted there kept their `owner` role. The reads stay open, and the façade,
 * whose gateways call the same endpoints through `auth.api.*`, keeps working.
 * That the list is complete is `src/auth/__tests__/closed-auth-paths.spec.ts`.
 */
describe('Better Auth’s organization routes (integration)', () => {
  let booted: BootedApp;
  let baseUrl: string;
  let dataSource: DataSource;

  beforeAll(async () => {
    booted = await bootApp();
    ({ baseUrl, dataSource } = booted);
  }, 180000);

  afterAll(() => booted?.stop());

  const json = (token: string) => ({
    accept: 'application/json',
    'content-type': 'application/json',
    authorization: `Bearer ${token}`,
  });

  /** A new account owning an organization it created through the façade. */
  async function owner(): Promise<{ id: string; email: string; token: string; orgId: string }> {
    const { id, email, token } = await signUp(baseUrl, 'owner');
    const created = await fetch(`${baseUrl}/api/v1/organizations`, {
      method: 'POST',
      headers: json(token),
      body: JSON.stringify({ name: 'Acme', slug: `acme-${randomUUID().slice(0, 8)}` }),
    });
    expect(created.status).toBe(201);
    const [{ organizationId }] = await dataSource.query(
      `SELECT "organizationId" FROM "member" WHERE "userId" = $1`,
      [id],
    );
    return { id, email, token, orgId: organizationId };
  }

  it('answer 404 to a client for every write of the roster, invitations or workspaces', async () => {
    const caller = await owner();

    expect(CLOSED_ORGANIZATION_PATHS).toContain('/organization/remove-member');
    for (const path of CLOSED_ORGANIZATION_PATHS) {
      const response = await fetch(`${baseUrl}/api/auth${path}`, {
        method: 'POST',
        headers: json(caller.token),
        body: JSON.stringify({
          organizationId: caller.orgId,
          memberIdOrEmail: caller.email,
          role: 'member',
        }),
      });
      expect({ path, status: response.status }).toEqual({ path, status: 404 });
    }

    // Nothing was written: still the one owner of their organization.
    const members = await dataSource.query(
      `SELECT "userId", "role" FROM "member" WHERE "organizationId" = $1`,
      [caller.orgId],
    );
    expect(members).toEqual([{ userId: caller.id, role: 'owner' }]);
  });

  it('keep the reads open', async () => {
    const caller = await owner();

    const response = await fetch(`${baseUrl}/api/auth/organization/list`, {
      headers: json(caller.token),
    });

    expect(response.status).toBe(200);
    expect((await response.json()) as unknown[]).toHaveLength(1);
  });

  // `disabledPaths` is checked by Better Auth's router alone; the façade's
  // gateways call `auth.api.*`, which must keep working.
  it('still serve the façade, which calls them on the server', async () => {
    const caller = await owner();

    const response = await fetch(`${baseUrl}/api/v1/organizations/${caller.orgId}/invitations`, {
      method: 'POST',
      headers: json(caller.token),
      body: JSON.stringify({ email: `invitee-${randomUUID()}@example.com` }),
    });

    expect(response.status).toBe(201);
  });

  // Better Auth's own list reads 100 invitations of any status, so a hundred
  // answered ones would leave no room for the one still pending.
  it('lists an organization’s pending invitations however many were answered, to a member only', async () => {
    const caller = await owner();
    await dataSource.query(
      `INSERT INTO "invitation" ("id", "organizationId", "email", "role", "status", "inviterId", "expiresAt")
       SELECT gen_random_uuid(), $1, 'answered-' || n || '@example.com', 'member', 'canceled', $2,
              now() + interval '1 day'
         FROM generate_series(1, 100) AS n`,
      [caller.orgId, caller.id],
    );
    const email = `invitee-${randomUUID()}@example.com`;
    const path = `${baseUrl}/api/v1/organizations/${caller.orgId}/invitations`;
    await fetch(path, {
      method: 'POST',
      headers: json(caller.token),
      body: JSON.stringify({ email }),
    });

    const listed = await fetch(path, { headers: json(caller.token) });
    expect(await listed.json()).toMatchObject([{ email, status: 'pending' }]);

    const stranger = await owner();
    const refused = await fetch(path, { headers: json(stranger.token) });
    expect(refused.status).toBe(403);
  });
});
