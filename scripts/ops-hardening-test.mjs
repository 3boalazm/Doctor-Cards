// Phase 4 · Step 1 — operational hardening (persistence guard, cron auth, retention run records, TLS policy,
// versioned migrations, migration CLI). Database parts run on in-memory PGlite (real Postgres engine); the
// migration CLI is exercised end-to-end through the real `pg` driver over a PGlite socket.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import net from 'node:net';
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { resolvePersistence, PERSISTENCE_NOT_CONFIGURED } from '../src/lib/persistence-mode.ts';
import { isCronAuthorized } from '../src/lib/cron-auth.ts';
import { pgConnectionConfig, INSECURE_DATABASE_TLS } from '../src/lib/pg-ssl.ts';
import { applySchema, appliedMigrations, createPgStore, singleSessionTransaction, MIGRATIONS, SCHEMA_VERSION, SCHEMA_AHEAD, MIGRATION_HISTORY_INVALID } from '../src/lib/store-pg.ts';
import { runRetention, summarizeRetention, RETENTION_STUCK_MINUTES } from '../src/lib/retention.ts';

// ---------- F8 — never fall back to the JSON file on a Vercel deployment ----------
assert.equal(resolvePersistence('postgres://x', 'production'), 'postgres');
assert.equal(resolvePersistence('', 'production'), 'missing');
assert.equal(resolvePersistence('', 'preview'), 'missing');
assert.equal(resolvePersistence('', 'development'), 'local-json', 'vercel dev / local use the JSON adapter');
assert.equal(resolvePersistence('', undefined), 'local-json', 'npm run dev and the test suite use the JSON adapter');
assert.match(PERSISTENCE_NOT_CONFIGURED, /^PERSISTENCE_NOT_CONFIGURED/);
const storeSource = await readFile(new URL('../src/lib/store.ts', import.meta.url), 'utf8');
assert.ok(storeSource.includes("persistenceMode === 'missing' ? refuse : json"), 'store.ts must route the missing mode to the refusing proxy');

// ---------- F1 — constant-time, fail-closed cron authentication ----------
assert.equal(isCronAuthorized('Bearer s3cret', 's3cret'), true);
assert.equal(isCronAuthorized('bearer s3cret', 's3cret'), true, 'scheme is case-insensitive');
assert.equal(isCronAuthorized('Bearer wrong', 's3cret'), false);
assert.equal(isCronAuthorized('Bearer s3cret-but-longer', 's3cret'), false);
assert.equal(isCronAuthorized('s3cret', 's3cret'), false, 'raw secret without Bearer is rejected');
assert.equal(isCronAuthorized(null, 's3cret'), false);
assert.equal(isCronAuthorized('Bearer ', ''), false, 'empty secret never authorises');
assert.equal(isCronAuthorized('Bearer undefined', undefined), false, 'missing secret never authorises');
const cronSource = await readFile(new URL('../src/app/api/cron/scan-retention/route.ts', import.meta.url), 'utf8');
assert.ok(!cronSource.includes('bearer === cronSecret'), 'no plain string comparison of the secret');
assert.ok(!cronSource.includes('.catch(() => undefined)'), 'the cron route must not swallow write failures');

// ---------- F5 — TLS policy that the connection string cannot weaken ----------
/** What node-postgres will actually use: the parsed URL is merged over the options object. */
const effectiveSsl = (url) => new pg.Client(pgConnectionConfig(url)).connectionParameters.ssl;
const neon = 'postgresql://u:p@ep-cool-name-pooler.eu-central-1.aws.neon.tech/neondb';
for (const query of ['', '?sslmode=require', '?sslmode=require&channel_binding=require', '?sslmode=verify-full', '?sslmode=verify-ca', '?ssl=true']) {
  const ssl = effectiveSsl(neon + query);
  assert.deepEqual(ssl, { rejectUnauthorized: true }, `effective TLS for "${query || '(no params)'}" must verify chain + hostname`);
  assert.equal(ssl.checkServerIdentity, undefined, 'hostname verification must not be replaced');
}
assert.ok(pgConnectionConfig(`${neon}?sslmode=require&channel_binding=require`).connectionString.includes('channel_binding=require'), 'non-TLS parameters are kept');
assert.equal(new URL(pgConnectionConfig(`${neon}?sslmode=require`).connectionString).searchParams.has('sslmode'), false, 'sslmode is removed so it cannot override the ssl object');
for (const bad of ['sslmode=no-verify', 'sslmode=disable', 'sslmode=allow', 'sslmode=prefer', 'ssl=0', 'ssl=false', 'uselibpqcompat=true&sslmode=require', 'sslmode=require&sslrootcert=/tmp/ca.pem', 'sslcert=/tmp/c.pem', 'sslkey=/tmp/k.pem', 'sslnegotiation=weird']) {
  assert.throws(() => pgConnectionConfig(`${neon}?${bad}`), (e) => e.message.startsWith(INSECURE_DATABASE_TLS), `"${bad}" must be refused`);
}
assert.throws(() => pgConnectionConfig('not a url'), (e) => e.message.startsWith(INSECURE_DATABASE_TLS), 'unparseable URL is refused');
assert.deepEqual(pgConnectionConfig('postgres://u:p@localhost:5432/db'), { connectionString: 'postgres://u:p@localhost:5432/db' }, 'local databases skip TLS');
assert.equal(new pg.Client(pgConnectionConfig('postgres://u:p@127.0.0.1/db')).connectionParameters.ssl, false);
const dbSource = await readFile(new URL('../src/lib/db.ts', import.meta.url), 'utf8');
assert.ok(dbSource.includes('pgConnectionConfig(databaseUrl())'), 'the runtime pool must use the enforced TLS policy');
assert.ok(!dbSource.includes('rejectUnauthorized: false'), 'certificate verification must not be disabled in code');

// ---------- F6 — versioned migrations ----------
const pgliteQuery = (db) => async (text, params) => (params?.length ? db.query(text, params) : { rows: ((await db.exec(text)).at(-1)?.rows ?? []) });
const tx = (db) => singleSessionTransaction(pgliteQuery(db));
const versionsOf = async (db) => (await db.query('SELECT version FROM dc_schema_migrations ORDER BY version')).rows.map((r) => r.version);
const allVersions = MIGRATIONS.map((m) => m.version);
assert.equal(SCHEMA_VERSION, allVersions.at(-1));
assert.deepEqual(allVersions, allVersions.map((_, i) => i + 1), 'code migrations are 1..n');

// Runtime with manageSchema:false never creates tables.
const empty = new PGlite();
await assert.rejects(() => createPgStore(pgliteQuery(empty), { manageSchema: false }).listCards(), 'with manageSchema:false the store must not create tables itself');

// Fresh database: every migration once, each recorded once; a second run applies nothing.
const db = new PGlite();
const query = pgliteQuery(db);
assert.deepEqual(await appliedMigrations(query), [], 'no versions before the first migration');
assert.deepEqual(await applySchema(tx(db)), { version: SCHEMA_VERSION, applied: allVersions });
assert.deepEqual(await applySchema(tx(db)), { version: SCHEMA_VERSION, applied: [] }, 'applied migrations are not executed again');
assert.deepEqual(await versionsOf(db), allVersions, 'each version recorded exactly once');

// Ordering: the advisory lock is the first statement of the transaction; history is read after it, before COMMIT.
const trace = [];
const traced = (inner) => async (text, params) => { trace.push(text.trim().split(/\s+/).slice(0, 3).join(' ')); return inner(text, params); };
await applySchema(singleSessionTransaction(traced(query)));
assert.equal(trace[0], 'BEGIN'); assert.match(trace[1], /^SELECT pg_advisory_xact_lock/, 'lock is taken before anything is read');
const readAt = trace.findIndex((t) => t.startsWith('SELECT version FROM'));
assert.ok(readAt > 1 && readAt < trace.indexOf('COMMIT'), 'history is read under the lock, inside the same transaction');

// Atomicity: a failing migration leaves neither its changes nor its version row behind.
const failing = [...MIGRATIONS, { version: allVersions.length + 1, name: 'broken', sql: 'CREATE TABLE dc_half_done (id int); SELECT * FROM table_that_does_not_exist' }];
await assert.rejects(() => applySchema(tx(db), failing));
assert.equal((await db.query(`SELECT to_regclass('dc_half_done') IS NULL AS absent`)).rows[0].absent, true, 'partial DDL of a failed migration is rolled back');
assert.deepEqual(await versionsOf(db), allVersions, 'a failed migration is not recorded');

// History validation: unknown future versions and gaps are refused, as are malformed code lists.
const ahead = new PGlite();
await applySchema(tx(ahead), [...MIGRATIONS, { version: allVersions.length + 1, name: 'from_newer_code', sql: 'SELECT 1' }]);
await assert.rejects(() => applySchema(tx(ahead)), (e) => e.message.startsWith(SCHEMA_AHEAD), 'a database migrated by newer code is refused');
const gap = new PGlite();
await applySchema(tx(gap));
await gap.query('DELETE FROM dc_schema_migrations WHERE version = 1');
await assert.rejects(() => applySchema(tx(gap)), (e) => e.message.startsWith(MIGRATION_HISTORY_INVALID), 'a non-contiguous history is refused');
await assert.rejects(() => applySchema(tx(new PGlite()), [MIGRATIONS[0], { version: 3, name: 'skips_two', sql: 'SELECT 1' }]), (e) => e.message.startsWith(MIGRATION_HISTORY_INVALID), 'a code list with gaps is refused');

const base = { doctorNameEn: '', specialty: 'x', phone: '', whatsapp: '', email: '', clinicAddress: '', mapsUrl: '', website: '', bio: '', portraitData: null, consentPhoto: false, extras: {} };

// Upgrade of a database created before lifecycle separation (no profile_status): the one-time backfill runs.
const legacy = new PGlite();
await legacy.exec(`
  CREATE SEQUENCE dc_serial_seq;
  CREATE TABLE dc_cards (id uuid PRIMARY KEY, token text UNIQUE NOT NULL, serial text UNIQUE NOT NULL, doctor_name_ar text NOT NULL,
    doctor_name_en text NOT NULL DEFAULT '', specialty text NOT NULL DEFAULT '', phone text NOT NULL DEFAULT '', whatsapp text NOT NULL DEFAULT '',
    email text NOT NULL DEFAULT '', clinic_address text NOT NULL DEFAULT '', maps_url text NOT NULL DEFAULT '', website text NOT NULL DEFAULT '',
    bio text NOT NULL DEFAULT '', edition text NOT NULL DEFAULT 'STANDARD', status text NOT NULL DEFAULT 'ACTIVE',
    distribution_status text NOT NULL DEFAULT 'NOT_DISTRIBUTED', distributed_at timestamptz, consent_profile boolean NOT NULL DEFAULT false,
    consent_photo boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now());
  INSERT INTO dc_cards (id, token, serial, doctor_name_ar, status, consent_profile) VALUES
    ('00000000-0000-0000-0000-000000000001', 't-consented', 'L-1', 'قديم بموافقة', 'ACTIVE', true),
    ('00000000-0000-0000-0000-000000000002', 't-noconsent', 'L-2', 'قديم بدون موافقة', 'ACTIVE', false),
    ('00000000-0000-0000-0000-000000000003', 't-suspended', 'L-3', 'قديم موقوف', 'SUSPENDED', true);`);
const legacyQuery = pgliteQuery(legacy);
assert.deepEqual((await applySchema(tx(legacy))).applied, allVersions);
const statusOf = async (target, token) => (await target.query('SELECT profile_status FROM dc_cards WHERE token = $1', [token])).rows[0].profile_status;
assert.equal(await statusOf(legacy, 't-consented'), 'PUBLISHED', 'legacy ACTIVE + consented card is published by the one-time backfill');
assert.equal(await statusOf(legacy, 't-noconsent'), 'DRAFT');
assert.equal(await statusOf(legacy, 't-suspended'), 'DRAFT');
const legacyStore = createPgStore(legacyQuery);
const legacyDraft = await legacyStore.createCard({ ...base, doctorNameAr: 'مسودة بموافقة', edition: 'STANDARD', consentProfile: true, profileStatus: 'DRAFT' }, null);
await applySchema(tx(legacy));
assert.equal(await statusOf(legacy, legacyDraft.token), 'DRAFT', 're-running migrations must not publish a consented draft');

// Database created by the earlier runtime-DDL release (tables + profile_status, but no version rows): the
// baseline is recorded without touching lifecycle states — including re-running the baseline SQL itself.
const runtimeEra = new PGlite();
const runtimeQuery = pgliteQuery(runtimeEra);
await runtimeQuery(MIGRATIONS[0].sql); // what every cold start used to execute
const eraStore = createPgStore(runtimeQuery, { manageSchema: false });
const consentedDraft = await eraStore.createCard({ ...base, doctorNameAr: 'مسودة', edition: 'STANDARD', consentProfile: true, profileStatus: 'DRAFT' }, null);
const unpublished = await eraStore.createCard({ ...base, doctorNameAr: 'غير منشور', edition: 'STANDARD', consentProfile: true, profileStatus: 'PUBLISHED' }, null);
await eraStore.setProfileStatus(unpublished.token, 'UNPUBLISHED', null);
await runtimeQuery(MIGRATIONS[0].sql);
assert.equal(await statusOf(runtimeEra, consentedDraft.token), 'DRAFT', 're-running the baseline SQL must not publish a consented draft');
assert.deepEqual((await applySchema(tx(runtimeEra))).applied, allVersions, 'a pre-versioning database gets its baseline recorded');
assert.equal(await statusOf(runtimeEra, consentedDraft.token), 'DRAFT', 'DRAFT preserved through the versioned upgrade');
assert.equal(await statusOf(runtimeEra, unpublished.token), 'UNPUBLISHED', 'UNPUBLISHED preserved through the versioned upgrade');

// ---------- F1/F2 — retention counting and durable run records ----------
const store = createPgStore(query, { manageSchema: false });
const card = await store.createCard({ ...base, doctorNameAr: 'اختبار', edition: 'STANDARD', consentProfile: true }, null);
await db.query(`INSERT INTO dc_scans (card_id, at) VALUES ($1, now() - interval '61 days'), ($1, now() - interval '90 days'), ($1, now() - interval '1 day')`, [card.id]);
assert.equal(await store.countExpiredScans(), 2);
assert.equal(await store.countExpiredScans(), 2, 'counting is non-destructive');

const logs = [];
const audits = [];
const deps = (overrides = {}) => ({
  startRun: store.startRetentionRun, finishRun: store.finishRetentionRun,
  countExpired: store.countExpiredScans, deleteExpired: store.cleanupExpiredScans,
  audit: async (action, details) => { audits.push(action); await store.recordAudit(action, null, details); },
  log: (level, entry) => logs.push({ level, ...entry }),
  ...overrides,
});
const scanCount = async () => (await db.query('SELECT count(*)::int AS n FROM dc_scans')).rows[0].n;

const dry = await runRetention(deps(), 'cron', true);
assert.equal(dry.httpStatus, 200); assert.equal(dry.body.wouldDelete, 2); assert.equal(dry.body.deleted, undefined); assert.equal(dry.body.auditRecorded, true);
assert.equal(await scanCount(), 3, 'dry run deletes nothing');
let overview = await store.retentionOverview();
assert.equal(overview.lastDryRun?.affected, 2); assert.equal(overview.lastSuccess, null, 'a dry run is not a successful retention run');
assert.equal(summarizeRetention(overview).stale, true);

const real = await runRetention(deps(), 'cron', false);
assert.equal(real.httpStatus, 200); assert.equal(real.body.deleted, 2);
assert.equal(await scanCount(), 1, 'recent scans are kept');
overview = await store.retentionOverview();
assert.equal(overview.lastSuccess?.status, 'SUCCEEDED'); assert.equal(overview.lastSuccess?.affected, 2); assert.equal(overview.lastSuccess?.trigger, 'cron');
assert.ok(overview.lastSuccess.durationMs >= 0 && overview.lastSuccess.finishedAt);
assert.equal(summarizeRetention(overview).stale, false);
assert.ok(logs.some((l) => l.level === 'info' && l.runId === real.body.runId && l.status === 'SUCCEEDED'), 'structured log line carries the run id');

// Audit write fails → the run is still recorded as SUCCEEDED; the failure is logged and reported, not swallowed.
logs.length = 0;
const auditDown = await runRetention(deps({ audit: async () => { throw new Error('audit table locked'); } }), 'cron', false);
assert.equal(auditDown.httpStatus, 200); assert.equal(auditDown.body.auditRecorded, false);
assert.ok(logs.some((l) => l.level === 'error' && l.stage === 'audit' && l.runId === auditDown.body.runId), 'audit failure is logged with the run id');
assert.equal((await store.retentionOverview()).lastSuccess?.id, auditDown.body.runId, 'status source of truth does not depend on the audit log');

// Deletion fails → FAILED run recorded, 500, RETENTION_FAILED audited.
const execDown = await runRetention(deps({ deleteExpired: async () => { throw new Error('statement timeout'); } }), 'cron', false);
assert.equal(execDown.httpStatus, 500); assert.equal(execDown.body.failureRecorded, true);
overview = await store.retentionOverview();
assert.equal(overview.lastFailure?.id, execDown.body.runId); assert.match(overview.lastFailure.error, /statement timeout/);
assert.equal(summarizeRetention(overview).lastFailureKind, 'failed');
assert.ok(audits.includes('RETENTION_FAILED'));

// Deletion fails AND recording the failure fails → still 500, both failures logged.
logs.length = 0;
const bothDown = await runRetention(deps({ deleteExpired: async () => { throw new Error('boom'); }, finishRun: async () => { throw new Error('db gone'); }, audit: async () => { throw new Error('db gone'); } }), 'admin', false);
assert.equal(bothDown.httpStatus, 500); assert.equal(bothDown.body.failureRecorded, false); assert.equal(bothDown.body.auditRecorded, false);
assert.ok(logs.some((l) => l.stage === 'finish-failed') && logs.some((l) => l.stage === 'audit'));

// Work succeeded but the result cannot be recorded → 500 (never a silent success).
const finishDown = await runRetention(deps({ finishRun: async () => { throw new Error('db gone'); } }), 'cron', true);
assert.equal(finishDown.httpStatus, 500); assert.equal(finishDown.body.resultRecorded, false);

// Start cannot be recorded → nothing is deleted.
let deleteCalled = false;
const startDown = await runRetention(deps({ startRun: async () => { throw new Error('read-only'); }, deleteExpired: async () => { deleteCalled = true; return 0; } }), 'cron', false);
assert.equal(startDown.httpStatus, 500); assert.equal(deleteCalled, false, 'no deletion without a recorded run');

// A run left STARTED (crash, or result not recorded) is reported as stuck after the timeout.
await db.query(`UPDATE dc_retention_runs SET started_at = now() - interval '${RETENTION_STUCK_MINUTES + 5} minutes' WHERE id = $1`, [finishDown.body.runId]);
overview = await store.retentionOverview();
assert.equal(overview.lastStuck?.id, finishDown.body.runId);
await assert.rejects(() => store.finishRetentionRun(real.body.runId, { status: 'SUCCEEDED', affected: 0 }), 'a finished run cannot be finished again');

// ---------- `npm run db:migrate` end-to-end over the real pg driver ----------
const reservePort = () => new Promise((resolve, reject) => { const s = net.createServer(); s.once('error', reject); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const runMigrate = (args, env) => new Promise((resolve, reject) => {
  const child = spawn(`npm run db:migrate${args.length ? ` -- ${args.join(' ')}` : ''}`, { cwd: new URL('../', import.meta.url), env: { ...process.env, DATABASE_URL_UNPOOLED: '', POSTGRES_URL_NON_POOLING: '', DIRECT_URL: '', ...env }, shell: true });
  let out = ''; child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { out += d; });
  child.once('error', reject); child.once('exit', (code) => resolve({ code, out }));
});
const migrateDb = new PGlite();
const port = await reservePort();
const server = new PGLiteSocketServer({ db: migrateDb, port, host: '127.0.0.1' });
await server.start();
try {
  const url = `postgres://postgres:not-a-real-password@127.0.0.1:${port}/postgres`;
  const missing = await runMigrate([], {});
  assert.equal(missing.code, 1); assert.match(missing.out, /No direct connection string/);
  const insecure = await runMigrate([], { DATABASE_URL_UNPOOLED: 'postgresql://u:secret-pass@ep-x.aws.neon.tech/db?sslmode=no-verify' });
  assert.equal(insecure.code, 1); assert.match(insecure.out, /INSECURE_DATABASE_TLS/);
  assert.ok(!insecure.out.includes('secret-pass'), 'credentials are never printed');
  const dryRunOut = await runMigrate([], { DATABASE_URL_UNPOOLED: url });
  assert.equal(dryRunOut.code, 0, dryRunOut.out); assert.match(dryRunOut.out, /pending: 1 \(baseline\), 2 \(retention_runs\)/); assert.match(dryRunOut.out, /Dry run/);
  assert.ok(!dryRunOut.out.includes('not-a-real-password'), 'credentials are never printed');
  assert.equal((await migrateDb.query(`SELECT to_regclass('dc_cards') IS NULL AS absent`)).rows[0].absent, true, 'dry run changes nothing');
  const applyOut = await runMigrate(['--apply'], { DATABASE_URL_UNPOOLED: url });
  assert.equal(applyOut.code, 0, applyOut.out); assert.match(applyOut.out, new RegExp(`Applied: ${allVersions.join(', ')}`));
  const again = await runMigrate(['--apply'], { DATABASE_URL_UNPOOLED: url });
  assert.equal(again.code, 0, again.out); assert.match(again.out, /already up to date/);
  assert.deepEqual(await versionsOf(migrateDb), allVersions);
} finally {
  await server.stop();
}

console.log('Ops hardening tests passed: persistence guard, cron auth, TLS policy (effective pg config), versioned migrations (fresh/legacy/runtime-era, atomic, draft-preserving), retention run records + failure paths, db:migrate CLI end-to-end');
