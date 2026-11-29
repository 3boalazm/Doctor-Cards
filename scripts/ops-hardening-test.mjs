// Phase 4 · Step 1 — operational hardening (persistence guard, cron auth, retention dry-run,
// TLS defaults, versioned schema). Database parts run on in-memory PGlite (real Postgres engine).
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { resolvePersistence, PERSISTENCE_NOT_CONFIGURED } from '../src/lib/persistence-mode.ts';
import { isCronAuthorized } from '../src/lib/cron-auth.ts';
import { pgSslOption } from '../src/lib/pg-ssl.ts';
import { applySchema, createPgStore, SCHEMA_VERSION } from '../src/lib/store-pg.ts';

// F8 — never fall back to the JSON file on a Vercel deployment.
assert.equal(resolvePersistence('postgres://x', 'production'), 'postgres');
assert.equal(resolvePersistence('', 'production'), 'missing');
assert.equal(resolvePersistence('', 'preview'), 'missing');
assert.equal(resolvePersistence('', 'development'), 'local-json', 'vercel dev / local use the JSON adapter');
assert.equal(resolvePersistence('', undefined), 'local-json', 'npm run dev and the test suite use the JSON adapter');
assert.match(PERSISTENCE_NOT_CONFIGURED, /^PERSISTENCE_NOT_CONFIGURED/);
const storeSource = await readFile(new URL('../src/lib/store.ts', import.meta.url), 'utf8');
assert.ok(storeSource.includes("persistenceMode === 'missing' ? refuse : json"), 'store.ts must route the missing mode to the refusing proxy');

// F1 — constant-time, fail-closed cron authentication.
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

// F5 — remote databases verify certificates; only local ones skip TLS.
assert.deepEqual(pgSslOption('postgresql://u:p@ep-cool-name.eu-central-1.aws.neon.tech/db?sslmode=require'), {});
assert.deepEqual(pgSslOption('postgres://u:p@db.example.com:5432/db'), {});
assert.equal(pgSslOption('postgres://u:p@localhost:5432/db'), undefined);
assert.equal(pgSslOption('postgres://u:p@127.0.0.1/db'), undefined);
assert.deepEqual(pgSslOption('not a url'), {}, 'unparseable → treated as remote and verified');
const dbSource = await readFile(new URL('../src/lib/db.ts', import.meta.url), 'utf8');
assert.ok(!dbSource.includes('rejectUnauthorized: false'), 'certificate verification must not be disabled in code');

// F6 — versioned, idempotent schema; runtime can run without DDL.
const pgliteQuery = (db) => async (text, params) => (params?.length ? db.query(text, params) : { rows: ((await db.exec(text)).at(-1)?.rows ?? []) });
const empty = new PGlite();
const noDdlOnEmpty = createPgStore(pgliteQuery(empty), { manageSchema: false });
await assert.rejects(() => noDdlOnEmpty.listCards(), 'with manageSchema:false the store must not create tables itself');
const db = new PGlite();
const query = pgliteQuery(db);
assert.equal(await applySchema(query), SCHEMA_VERSION);
assert.equal(await applySchema(query), SCHEMA_VERSION, 'applying twice is a no-op');
const versions = await db.query('SELECT version FROM dc_schema_migrations');
assert.deepEqual(versions.rows.map((r) => r.version), [SCHEMA_VERSION], 'version recorded exactly once');
const store = createPgStore(query, { manageSchema: false });

// F1/F2 — retention dry run counts without deleting; real run reports the count; last run is queryable.
const base = { doctorNameEn: '', specialty: 'x', phone: '', whatsapp: '', email: '', clinicAddress: '', mapsUrl: '', website: '', bio: '', portraitData: null, consentPhoto: false, extras: {} };
const card = await store.createCard({ ...base, doctorNameAr: 'اختبار', edition: 'STANDARD', consentProfile: true }, null);
await db.query(`INSERT INTO dc_scans (card_id, at) VALUES ($1, now() - interval '61 days'), ($1, now() - interval '90 days'), ($1, now() - interval '1 day')`, [card.id]);
assert.equal(await store.countExpiredScans(), 2);
assert.equal(await store.countExpiredScans(), 2, 'counting is non-destructive');
assert.equal(await store.cleanupExpiredScans(), 2, 'real run returns how many rows it deleted');
assert.equal(await store.cleanupExpiredScans(), 0);
assert.equal((await db.query('SELECT count(*)::int AS n FROM dc_scans')).rows[0].n, 1, 'recent scans are kept');
assert.equal(await store.lastAudit(['RETENTION_RUN']), null);
await store.recordAudit('RETENTION_RUN', null, 'first');
await new Promise((resolve) => setTimeout(resolve, 5));
await store.recordAudit('RETENTION_RUN', null, 'second');
await store.recordAudit('CARD_CREATED', null, 'other');
assert.equal((await store.lastAudit(['RETENTION_RUN'])).details, 'second', 'lastAudit returns the most recent matching entry');

console.log('Ops hardening tests passed: persistence guard, cron auth, retention dry-run/count, last-run audit, TLS defaults, versioned schema');
