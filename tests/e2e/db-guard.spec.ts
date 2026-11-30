import { spawnSync } from 'node:child_process';
import { test, expect } from '@playwright/test';

// The reset fixture truncates every dc_* table, so the suite must refuse any database that is not the dedicated,
// throwaway test database — even on localhost. These checks load env.ts in a separate Node process.
const loadEnv = (url: string) => spawnSync(process.execPath, ['--input-type=module', '-e', "await import('./tests/e2e/support/env.ts')"], { env: { ...process.env, E2E_DATABASE_URL: url }, encoding: 'utf8' });

test.describe('E2E database guard', () => {
  test('refuses a local database that is not doctor_cards_e2e', () => {
    for (const url of ['postgres://u:p@127.0.0.1:5432/postgres', 'postgres://u:p@localhost/doctor_cards', 'postgres://u:p@localhost/']) {
      const result = loadEnv(url);
      expect(result.status, `${url} must be refused`).not.toBe(0);
      expect(result.stderr).toContain('doctor_cards_e2e');
    }
  });

  test('refuses a remote host even with the right name', () => {
    const result = loadEnv('postgres://u:p@db.example.com:5432/doctor_cards_e2e');
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('local, throwaway PostgreSQL');
  });

  test('accepts the dedicated local test database', () => {
    expect(loadEnv('postgres://u:p@127.0.0.1:5432/doctor_cards_e2e').status).toBe(0);
  });
});
