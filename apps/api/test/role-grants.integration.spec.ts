import { randomUUID } from 'node:crypto';
import type { PermissionDefinition } from '@flama/shared';
import type { DataSource } from 'typeorm';
import { type BootedApp, bootApp, signUp } from './booted-app';

/**
 * What a person may put on a role, through the running API and with the
 * abilities their real roles build. The regression: an organization owner, whose
 * `manage Member` holds in their organization alone, wrote the rule without
 * that condition. How containment compares two rules is `can-grant.spec.ts`.
 */
describe('granting permissions through a role (integration)', () => {
  // biome-ignore lint/suspicious/noTemplateCurlyInString: a condition placeholder, not a template literal
  const OWN = { organizationId: '${activeOrganizationId}' };
  const MANAGE_MEMBERS: PermissionDefinition = { action: 'manage', subject: 'Member' };
  const MANAGE_OWN_MEMBERS: PermissionDefinition = { ...MANAGE_MEMBERS, conditions: OWN };

  let booted: BootedApp;
  let baseUrl: string;
  let dataSource: DataSource;

  beforeAll(async () => {
    booted = await bootApp();
    ({ baseUrl, dataSource } = booted);
  }, 180000);

  afterAll(() => booted?.stop());

  interface Caller {
    id: string;
    token: string;
    orgId?: string;
  }

  /** What these cases read of an answer, whichever route gave it. */
  interface Answer {
    id: string;
    code: string;
    grantable: PermissionDefinition[];
  }

  async function call(caller: Caller, method: string, path: string, body?: unknown) {
    const response = await fetch(`${baseUrl}/api/v1${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${caller.token}`,
        ...(caller.orgId ? { 'x-active-organization': caller.orgId } : {}),
      },
      body: JSON.stringify(body),
    });
    return { status: response.status, body: (await response.json()) as Answer };
  }

  /** A new account owning an organization it created, with the roles that gives it. */
  async function owner(): Promise<Caller> {
    const account = await signUp(baseUrl, 'owner');
    const created = await call(account, 'POST', '/organizations', {
      name: 'Acme',
      slug: `acme-${randomUUID().slice(0, 8)}`,
    });
    expect(created.status).toBe(201);
    return { ...account, orgId: created.body.id };
  }

  async function superadmin(): Promise<Caller> {
    const account = await signUp(baseUrl, 'superadmin');
    await dataSource.query(`UPDATE "user" SET "role" = 'superadmin' WHERE "id" = $1`, [account.id]);
    return account;
  }

  const newRole = (permissions: PermissionDefinition[]) => ({
    name: `role-${randomUUID().slice(0, 8)}`,
    permissions,
  });

  /** A role of the owner's organization stored with a rule wider than they hold. */
  async function widerRole(orgId: string | undefined): Promise<string> {
    const id = randomUUID();
    await dataSource.query(
      `INSERT INTO "role" ("id", "name", "organizationId", "permissions") VALUES ($1, $2, $3, $4)`,
      [id, `wide-${id}`, orgId, JSON.stringify([MANAGE_MEMBERS])],
    );
    return id;
  }

  const stored = async (id: string): Promise<PermissionDefinition[]> =>
    (await dataSource.query(`SELECT "permissions" FROM "role" WHERE "id" = $1`, [id]))[0]
      .permissions;

  it('refuses an owner the unconditioned form of a rule they hold in their organization', async () => {
    const caller = await owner();

    const created = await call(caller, 'POST', '/roles', newRole([MANAGE_MEMBERS]));

    expect(created).toMatchObject({
      status: 403,
      body: { code: 'ROLE_005', ungrantable: [MANAGE_MEMBERS] },
    });
  });

  it('refuses it on both ways to edit a role, and leaves the role as it was', async () => {
    const caller = await owner();
    const role = await call(caller, 'POST', '/roles', newRole([MANAGE_OWN_MEMBERS]));
    const permissions = [MANAGE_MEMBERS];

    const patched = await call(caller, 'PATCH', `/roles/${role.body.id}`, { permissions });
    const put = await call(caller, 'PUT', `/roles/${role.body.id}/permissions`, { permissions });

    expect([patched.body.code, put.body.code]).toEqual(['ROLE_005', 'ROLE_005']);
    expect(await stored(role.body.id)).toEqual([MANAGE_OWN_MEMBERS]);
  });

  it('refuses an owner a rule naming another organization', async () => {
    const caller = await owner();
    const elsewhere = { ...MANAGE_MEMBERS, conditions: { organizationId: randomUUID() } };

    const created = await call(caller, 'POST', '/roles', newRole([elsewhere]));

    expect(created).toMatchObject({ status: 403, body: { code: 'ROLE_005' } });
  });

  it('lets an owner grant what they hold, by placeholder, by id, or narrower', async () => {
    const caller = await owner();
    const permissions = [
      MANAGE_OWN_MEMBERS,
      { ...MANAGE_MEMBERS, conditions: { organizationId: caller.orgId } },
      { action: 'read', subject: 'Member', conditions: { ...OWN, role: 'member' } },
    ];

    const created = await call(caller, 'POST', '/roles', newRole(permissions));
    const edited = await call(caller, 'PUT', `/roles/${created.body.id}/permissions`, {
      permissions,
    });

    expect([created.status, edited.status]).toEqual([201, 200]);
    expect(await stored(created.body.id)).toEqual(permissions);
  });

  it('lets an owner describe a role whose rules are wider than theirs, and keeps them', async () => {
    const caller = await owner();
    const roleId = await widerRole(caller.orgId);

    const edited = await call(caller, 'PATCH', `/roles/${roleId}`, { description: 'Reviews' });

    expect(edited).toMatchObject({ status: 200, body: { description: 'Reviews' } });
    expect(await stored(roleId)).toEqual([MANAGE_MEMBERS]);
  });

  it('lets a superadmin grant anything, and assign the owner role', async () => {
    const caller = await superadmin();
    const [{ id: ownerRoleId }] = await dataSource.query(
      `SELECT "id" FROM "role" WHERE "name" = 'owner' AND "organizationId" IS NULL`,
    );

    const created = await call(
      caller,
      'POST',
      '/roles',
      newRole([{ action: 'manage', subject: 'all' }, MANAGE_MEMBERS, MANAGE_OWN_MEMBERS]),
    );
    const assigned = await call(caller, 'PUT', `/users/${caller.id}/roles`, {
      roleIds: [ownerRoleId, created.body.id],
    });

    expect([created.status, assigned.status]).toEqual([201, 200]);
  });

  it('offers in the catalog only what the write accepts without conditions', async () => {
    const forOwner = await call(await owner(), 'GET', '/authz/catalog');
    const forSuperadmin = await call(await superadmin(), 'GET', '/authz/catalog');

    // What every account holds outright, and nothing held for the organization alone.
    expect(forOwner.body.grantable).toEqual([
      { action: 'read', subject: 'Organization' },
      { action: 'create', subject: 'Organization' },
    ]);
    expect(forSuperadmin.body.grantable).toContainEqual({ action: 'read', subject: 'Role' });
  });
});
