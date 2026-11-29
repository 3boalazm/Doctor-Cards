// Migration concurrency against a REAL PostgreSQL server with independent sessions (PGlite is single-session,
// so it cannot prove this). Runs when TEST_DATABASE_URL points at a local throwaway Postgres — CI provides one
// as a service container; locally it is skipped. Each run works in its own fresh schema and drops it afterwards.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { applySchema, singleSessionTransaction, MIGRATIONS } from '../src/lib/store-pg.ts';
import { isLocalDatabaseHost, pgConnectionConfig } from '../src/lib/pg-ssl.ts';

const url = process.env.TEST_DATABASE_URL;
if (!url) {
  console.log('Postgres concurrency test skipped: TEST_DATABASE_URL not set (CI runs it against a postgres service container).');
  process.exit(0);
}
if (!isLocalDatabaseHost(url)) throw new Error('TEST_DATABASE_URL must point at a local, throwaway PostgreSQL (localhost / 127.0.0.1).');

const SESSIONS = 6;
const admin = new pg.Client(pgConnectionConfig(url));
await admin.connect();

async function race(migrations) {
  const schema = `dc_conc_${Date.now()}_${randomBytes(3).toString('hex')}`;
  await admin.query(`CREATE SCHEMA ${schema}`);
  const clients = [];
  try {
    for (let i = 0; i < SESSIONS; i++) {
      const client = new pg.Client({ ...pgConnectionConfig(url), options: `-c search_path=${schema}` });
      await client.connect();
      clients.push(client);
    }
    const pids = await Promise.all(clients.map(async (c) => (await c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid));
    assert.equal(new Set(pids).size, SESSIONS, 'every migrator runs in its own PostgreSQL backend session');
    // Start all migrators at the same moment.
    const results = await Promise.allSettled(clients.map((c) => applySchema(singleSessionTransaction((text, params) => c.query(text, params)), migrations)));
    const failures = results.filter((r) => r.status === 'rejected').map((r) => r.reason.message);
    assert.deepEqual(failures, [], 'no concurrent migrator may fail');
    const applied = results.map((r) => r.value.applied);
    const all = migrations.map((m) => m.version);
    assert.equal(applied.filter((a) => a.length).length, 1, 'exactly one migrator applies the migrations');
    assert.deepEqual(applied.find((a) => a.length), all);
    assert.ok(applied.filter((a) => !a.length).length === SESSIONS - 1, 'every other migrator finds nothing pending');
    const versions = (await admin.query(`SELECT version FROM ${schema}.dc_schema_migrations ORDER BY version`)).rows.map((r) => r.version);
    assert.deepEqual(versions, all, 'each version recorded exactly once');
    return { schema, versions };
  } finally {
    await Promise.all(clients.map((c) => c.end().catch(() => undefined)));
    // the caller inspects the schema before it is dropped
  }
}

try {
  // 1) Deliberately NON-idempotent migrations: a second execution would fail (CREATE TABLE without IF NOT
  //    EXISTS) or double-count (INSERT). The sleep holds the lock long enough for every other session to queue.
  const probe = [
    { version: 1, name: 'probe_table', sql: 'CREATE TABLE probe (n integer NOT NULL); SELECT pg_sleep(0.5)' },
    { version: 2, name: 'probe_insert', sql: 'INSERT INTO probe (n) VALUES (1)' },
  ];
  const first = await race(probe);
  const { rows } = await admin.query(`SELECT count(*)::int AS n FROM ${first.schema}.probe`);
  assert.equal(rows[0].n, 1, 'the non-idempotent data migration executed exactly once');
  await admin.query(`DROP SCHEMA ${first.schema} CASCADE`);

  // 2) The real migrations, raced on a fresh schema.
  const real = await race(MIGRATIONS);
  await admin.query(`DROP SCHEMA ${real.schema} CASCADE`);

  console.log(`Postgres concurrency tests passed: ${SESSIONS} independent sessions, lock-before-read, non-idempotent migration executed once, real migrations raced cleanly`);
} finally {
  await admin.end();
}
