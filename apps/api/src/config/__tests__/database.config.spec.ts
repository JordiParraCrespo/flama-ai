/**
 * `.env.example` and the dev compose ship the database password `flama`, and a
 * blank `DB_PASSWORD` falls back to it: production must refuse to boot on it,
 * while development keeps working out of the box.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { databaseConfig } from '../database.config';

afterEach(() => {
  vi.unstubAllEnvs();
});

const boot = (nodeEnv: string, password: string) => {
  vi.stubEnv('NODE_ENV', nodeEnv);
  vi.stubEnv('DB_PASSWORD', password);
  return () => databaseConfig();
};

describe('DB_PASSWORD', () => {
  it('refuses the development password, or none, in production', () => {
    for (const password of ['flama', '', '   ']) {
      expect(boot('production', password)).toThrow(/DB_PASSWORD/);
    }
  });

  it('boots production on a password of its own', () => {
    expect(boot('production', 'kV9s2LrQ7tXw')().password).toBe('kV9s2LrQ7tXw');
  });

  it('keeps development and test booting on the default', () => {
    expect(boot('development', '')().password).toBe('flama');
    expect(boot('test', 'flama')().password).toBe('flama');
  });
});
