// Synthetic, test-only values for the isolated E2E server. They protect nothing real: the server runs on
// localhost against a throwaway data directory or a throwaway local PostgreSQL that is wiped before each test.
import path from 'node:path';

const port = Number(process.env.E2E_PORT || 3217);
/** The only database name the suite will ever connect to — it is wiped before every test. */
export const E2E_DATABASE_NAME = 'doctor_cards_e2e';
const databaseUrl = process.env.E2E_DATABASE_URL || '';
if (databaseUrl) {
  const url = new URL(databaseUrl);
  if (!['localhost', '127.0.0.1', '::1', '[::1]'].includes(url.hostname)) throw new Error('E2E_DATABASE_URL must point at a local, throwaway PostgreSQL.');
  // localhost alone is not proof of a throwaway database (it could be a developer's real local DB): require the dedicated name.
  if (decodeURIComponent(url.pathname.replace(/^\//, '')) !== E2E_DATABASE_NAME) throw new Error(`E2E_DATABASE_URL must use the dedicated test database "${E2E_DATABASE_NAME}"; refusing to wipe "${url.pathname.slice(1) || '(default)'}".`);
}

export const E2E = {
  port,
  baseURL: `http://127.0.0.1:${port}`,
  /** Second server on the same store, started WITH a synthetic CRON_SECRET (the primary one has none, like Production today). */
  cronPort: port + 1,
  cronBaseURL: `http://127.0.0.1:${port + 1}`,
  cronSecret: 'e2e-cron-secret-synthetic-only-7f3a',
  /** Bootstraps the OWNER account "admin" on first login (see src/lib/auth.ts). */
  ownerPassword: 'e2e-owner-password-synthetic-only',
  authSecret: 'e2e-auth-secret-synthetic-only-0123456789abcdef',
  /** When set, the server and the reset fixture use this local PostgreSQL; otherwise the JSON dev store in dataDir. */
  databaseUrl,
  dataDir: path.resolve('test-results', 'e2e-data'),
};
