// Synthetic, test-only values for the isolated E2E server. They protect nothing real: the server runs on
// localhost against a throwaway data directory or a throwaway local PostgreSQL that is wiped before each test.
import path from 'node:path';

const port = Number(process.env.E2E_PORT || 3217);
const databaseUrl = process.env.E2E_DATABASE_URL || '';
if (databaseUrl) {
  const host = new URL(databaseUrl).hostname;
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(host)) throw new Error('E2E_DATABASE_URL must point at a local, throwaway PostgreSQL.');
}

export const E2E = {
  port,
  baseURL: `http://127.0.0.1:${port}`,
  /** Bootstraps the OWNER account "admin" on first login (see src/lib/auth.ts). */
  ownerPassword: 'e2e-owner-password-synthetic-only',
  authSecret: 'e2e-auth-secret-synthetic-only-0123456789abcdef',
  /** When set, the server and the reset fixture use this local PostgreSQL; otherwise the JSON dev store in dataDir. */
  databaseUrl,
  dataDir: path.resolve('test-results', 'e2e-data'),
};
