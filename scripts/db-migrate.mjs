// Versioned schema migrations over a DIRECT (non-pooled) connection.
//
//   npm run db:migrate            → dry run: connects read-only, lists applied and pending migrations, changes nothing
//   npm run db:migrate -- --apply → applies each pending migration atomically with its dc_schema_migrations row
//
// Reads DATABASE_URL_UNPOOLED, POSTGRES_URL_NON_POOLING or DIRECT_URL (in that order) from the environment.
// Never prints the connection string. Run it against Preview first; Production requires owner approval.
// After the first successful apply, set DC_SKIP_RUNTIME_SCHEMA=1 so the runtime role no longer runs DDL.
//
// Requires Node ≥ 22.18 (built-in TypeScript type stripping loads src/lib/*.ts directly; see package.json engines).
import pg from 'pg';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 18)) {
  console.error(`db:migrate needs Node >= 22.18 (found ${process.versions.node}): it loads TypeScript sources with Node's built-in type stripping.`);
  process.exit(2);
}
// Dynamic imports so the version check above runs before Node tries to load .ts files.
const { applySchema, appliedMigrations, singleSessionTransaction, MIGRATIONS, SCHEMA_VERSION } = await import('../src/lib/store-pg.ts');
const { pgConnectionConfig } = await import('../src/lib/pg-ssl.ts');

const url = process.env.DATABASE_URL_UNPOOLED || process.env.POSTGRES_URL_NON_POOLING || process.env.DIRECT_URL || '';
const apply = process.argv.includes('--apply');

if (!url) {
  console.error('No direct connection string. Set DATABASE_URL_UNPOOLED (or POSTGRES_URL_NON_POOLING / DIRECT_URL).');
  process.exit(1);
}
let target = '(unparseable URL)';
try { const { hostname, pathname } = new URL(url); target = `${hostname.replace(/^[^.]+/, '***')}${pathname}`; } catch { /* keep placeholder */ }
console.log(`Target: ${target} · code schema version ${SCHEMA_VERSION}`);

let config;
try { config = pgConnectionConfig(url); } catch (error) { console.error(error.message); process.exit(1); }
const client = new pg.Client(config);
await client.connect();
try {
  const query = (text, params) => client.query(text, params);
  const before = await appliedMigrations(query);
  const pending = MIGRATIONS.filter((m) => !before.includes(m.version));
  console.log(`Recorded versions: ${before.length ? before.join(', ') : 'none'} · pending: ${pending.length ? pending.map((m) => `${m.version} (${m.name})`).join(', ') : 'none'}`);
  if (!apply) {
    console.log('Dry run — nothing changed. Re-run with --apply to apply pending migrations.');
  } else {
    // One transaction on this client: advisory lock → read + validate history → apply pending → record.
    const { applied } = await applySchema(singleSessionTransaction(query));
    const after = await appliedMigrations(query);
    console.log(`Applied: ${applied.length ? applied.join(', ') : 'nothing (already up to date)'} · recorded versions now: ${after.join(', ')}`);
  }
} finally {
  await client.end();
}
