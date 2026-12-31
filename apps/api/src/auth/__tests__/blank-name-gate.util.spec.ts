import { APIError } from 'better-auth/api';
import { describe, expect, it } from 'vitest';
import { refuseBlankName } from '../infrastructure/blank-name-gate.util';

/**
 * What breaks this: an account called "   ", made by calling Better Auth's
 * route directly. That the routes run the gate is `auth.integration.spec.ts`.
 */
describe('refuseBlankName', () => {
  const named = { name: 'Ada Lovelace', firstName: 'Ada', lastName: 'Lovelace' };

  it.each(['name', 'firstName', 'lastName'])('refuses a %s of spaces', (field) => {
    for (const path of ['/sign-up/email', '/update-user']) {
      expect(() => refuseBlankName(path, { ...named, [field]: ' \t ' })).toThrow(APIError);
    }
  });

  it('takes a name, and an update that names nothing', () => {
    expect(() => refuseBlankName('/sign-up/email', named)).not.toThrow();
    expect(() => refuseBlankName('/update-user', { image: null })).not.toThrow();
  });

  it('leaves the other routes alone', () => {
    expect(() => refuseBlankName('/admin/create-user', { lastName: '' })).not.toThrow();
    expect(() => refuseBlankName(undefined, undefined)).not.toThrow();
  });
});
