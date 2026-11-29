// Versioned schema migration over a DIRECT (non-pooled) connection.
//
//   npm run db:migrate            → dry run: shows the target (host masked) and schema version, changes nothing
//   npm run db:migrate -- --apply → creates/upgrades tables and records the version in dc_schema_migrations
//
// Reads DATABASE_URL_UNPOOLED, POSTGRES_URL_NON_POOLING or DIRECT_URL (in that order) from the environment.
// Never prints the connection string. Run it against Preview first; Production requires owner approval.
// After the first successful apply, set DC_SKIP_RUNTIME_SCHEMA=1 so the runtime role no longer runs DDL.
import pg from 'pg';
import { applySchema, SCHEMA_VERSION } from '../src/lib/store-pg.ts';
import { pgSslOption } from '../src/lib/pg-ssl.ts';

const LOCK_KEY = 727274; // arbitrary constant: serialises concurrent migrators via pg_advisory_lock
const url = process.env.DATABASE_URL_UNPOOLED || process.env.POSTGRES_URL_NON_POOLING || process.env.DIRECT_URL || '';
const apply = process.argv.includes('--apply');

if (!url) {
  console.error('No direct connection string. Set DATABASE_URL_UNPOOLED (or POSTGRES_URL_NON_POOLING / DIRECT_URL).');
  process.exit(1);
}
let target = '(unparseable URL)';
try { const { hostname, pathname } = new URL(url); target = `${hostname.replace(/^[^.]+/, '***')}${pathname}`; } catch { /* keep placeholder */ }
console.log(`Target: ${target} · schema version ${SCHEMA_VERSION}`);
if (!apply) {
  console.log('Dry run — nothing changed. Re-run with --apply to create/upgrade tables.');
  process.exit(0);
}

const client = new pg.Client({ connectionString: url, ssl: pgSslOption(url) });
await client.connect();
try {
  await client.query('SELECT pg_advisory_lock($1)', [LOCK_KEY]);
  const version = await applySchema((text, params) => client.query(text, params));
  const { rows } = await client.query('SELECT version, applied_at FROM dc_schema_migrations ORDER BY version');
  console.log(`Applied schema version ${version}. Recorded versions: ${rows.map((r) => r.version).join(', ')}`);
} finally {
  await client.query('SELECT pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => undefined);
  await client.end();
}
