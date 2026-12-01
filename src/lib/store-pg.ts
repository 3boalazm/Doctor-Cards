import { randomBytes, randomUUID } from 'node:crypto';
import type { DoctorCard, ListedCard, AdminSummary, PrintJob, AnalyticsSummary, ProfileStatus, PrintStatus, ClaimResult, DoctorLoginResult } from './store-json';
import type { ConsentEvent, ConsentSource, Actor } from './consent';
import type { AuditEntry } from './audit';
import { normalizeExtras } from './profile-extras.ts'; // explicit extension: loaded directly by Node in scripts/pg-store-test.mjs
import { generateClaimPin, encryptClaimPin, decryptClaimPin, verifyClaimPin } from './claim-pin.ts';
import { hashPassword, verifyPassword } from './passwords.ts';
import { CONSENT_TEXT_VERSION, consentActorName } from './consent.ts';
import { RETENTION_STUCK_MINUTES, type RetentionOutcome, type RetentionOverview, type RetentionRun, type RetentionTrigger } from './retention.ts';
import { bookingCode, bookingRetentionCutoff, type Booking, type BookingInput } from './booking.ts';
import { EDIT_LOCK_MINUTES, EDIT_MAX_FAILURES, generateEditCode, hashEditCode, verifyEditCode } from './doctor-access.ts';

export type Query = (text: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
type Create = Omit<DoctorCard, 'id' | 'token' | 'createdAt' | 'status' | 'serial' | 'distributionStatus' | 'profileStatus' | 'printStatus' | 'hasClaimPin' | 'hasDoctorAccess'> & { profileStatus?: ProfileStatus };
type DetailsPatch = Partial<Pick<DoctorCard, 'doctorNameAr' | 'doctorNameEn' | 'specialty' | 'phone' | 'whatsapp' | 'email' | 'clinicAddress' | 'mapsUrl' | 'website' | 'bio' | 'portraitData' | 'extras' | 'edition' | 'consentProfile' | 'consentPhoto'>>;
export type DisableResult = { ok: true; admin: AdminSummary } | { ok: false; reason: 'not-found' | 'last-owner' };

/**
 * Migration 1 — baseline. Matches every database created by earlier runtime-DDL releases, and is safe to run
 * on them: every statement is IF NOT EXISTS / guarded, and the only data backfill is guarded (see below).
 */
const BASELINE = `
CREATE SEQUENCE IF NOT EXISTS dc_serial_seq;
CREATE TABLE IF NOT EXISTS dc_cards (
  id uuid PRIMARY KEY, token text UNIQUE NOT NULL, serial text UNIQUE NOT NULL,
  doctor_name_ar text NOT NULL, doctor_name_en text NOT NULL DEFAULT '', specialty text NOT NULL DEFAULT '',
  phone text NOT NULL DEFAULT '', whatsapp text NOT NULL DEFAULT '', email text NOT NULL DEFAULT '',
  clinic_address text NOT NULL DEFAULT '', maps_url text NOT NULL DEFAULT '', website text NOT NULL DEFAULT '', bio text NOT NULL DEFAULT '',
  edition text NOT NULL DEFAULT 'STANDARD', status text NOT NULL DEFAULT 'ACTIVE', distribution_status text NOT NULL DEFAULT 'NOT_DISTRIBUTED',
  distributed_at timestamptz, consent_profile boolean NOT NULL DEFAULT false, consent_photo boolean NOT NULL DEFAULT false,
  portrait_data text, created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE dc_cards ADD COLUMN IF NOT EXISTS portrait_data text;
ALTER TABLE dc_cards ADD COLUMN IF NOT EXISTS extras jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE dc_cards ADD COLUMN IF NOT EXISTS claim_pin text;
ALTER TABLE dc_cards ADD COLUMN IF NOT EXISTS claim_failures integer NOT NULL DEFAULT 0;
ALTER TABLE dc_cards ADD COLUMN IF NOT EXISTS claim_locked_until timestamptz;
-- Lifecycle separation. The backfill (ACTIVE + consented cards become PUBLISHED) runs ONLY in the same
-- transaction that first creates profile_status. Re-running this script must never touch existing rows:
-- an unconditional UPDATE here would publish every consented DRAFT on each run.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'dc_cards' AND column_name = 'profile_status') THEN
    ALTER TABLE dc_cards ADD COLUMN profile_status text NOT NULL DEFAULT 'DRAFT';
    UPDATE dc_cards SET profile_status = 'PUBLISHED' WHERE status = 'ACTIVE' AND consent_profile;
  END IF;
END $$;
ALTER TABLE dc_cards ADD COLUMN IF NOT EXISTS print_status text NOT NULL DEFAULT 'NOT_PRINTED';
CREATE TABLE IF NOT EXISTS dc_scans (card_id uuid NOT NULL REFERENCES dc_cards(id) ON DELETE CASCADE, at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS dc_scans_at ON dc_scans(at);
CREATE TABLE IF NOT EXISTS dc_monthly (card_id uuid NOT NULL REFERENCES dc_cards(id) ON DELETE CASCADE, month text NOT NULL, count integer NOT NULL DEFAULT 0, PRIMARY KEY (card_id, month));
CREATE TABLE IF NOT EXISTS dc_admins (
  id uuid PRIMARY KEY, username text UNIQUE NOT NULL, display_name text NOT NULL DEFAULT '',
  role text NOT NULL DEFAULT 'OPERATOR' CHECK (role IN ('OWNER','OPERATOR')),
  password_hash text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), disabled_at timestamptz
);
CREATE TABLE IF NOT EXISTS dc_consent_events (
  id uuid PRIMARY KEY, card_id uuid NOT NULL REFERENCES dc_cards(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('PROFILE','PHOTO')), action text NOT NULL CHECK (action IN ('GRANT','WITHDRAW')),
  source text NOT NULL, actor_id text, actor_name text NOT NULL, text_version text NOT NULL,
  at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dc_consent_events_card ON dc_consent_events(card_id, at);
CREATE TABLE IF NOT EXISTS dc_audit (
  id uuid PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(),
  actor_id text, actor_name text NOT NULL, action text NOT NULL,
  card_id uuid REFERENCES dc_cards(id) ON DELETE SET NULL,
  details text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS dc_audit_at ON dc_audit(at DESC);
CREATE TABLE IF NOT EXISTS dc_print_jobs (
  id uuid PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(),
  actor_id text, actor_name text NOT NULL,
  sheet text NOT NULL DEFAULT 'single', bleed boolean NOT NULL DEFAULT true, crop_marks boolean NOT NULL DEFAULT true,
  note text NOT NULL DEFAULT '', card_tokens jsonb NOT NULL DEFAULT '[]'::jsonb, status text NOT NULL DEFAULT 'PRINT_INITIATED'
);
ALTER TABLE dc_print_jobs ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'PRINT_INITIATED';`;

/** Migration 2 — durable retention-run records (src/lib/retention.ts), read by /api/status. */
const RETENTION_RUNS = `
CREATE TABLE IF NOT EXISTS dc_retention_runs (
  id uuid PRIMARY KEY, trigger text NOT NULL CHECK (trigger IN ('cron','admin')), dry_run boolean NOT NULL,
  status text NOT NULL CHECK (status IN ('STARTED','SUCCEEDED','FAILED')),
  started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz, duration_ms integer, affected integer, error text
);
CREATE INDEX IF NOT EXISTS dc_retention_runs_started ON dc_retention_runs(started_at DESC);`;

/** Migration 3 — patient booking requests (deleted with their card). */
const BOOKINGS = `
CREATE TABLE IF NOT EXISTS dc_bookings (
  id uuid PRIMARY KEY, card_id uuid NOT NULL REFERENCES dc_cards(id) ON DELETE CASCADE, code text UNIQUE NOT NULL,
  patient_name text NOT NULL, patient_phone text NOT NULL, booking_date date NOT NULL, booking_time text NOT NULL,
  note text NOT NULL DEFAULT '', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS dc_bookings_card ON dc_bookings(card_id, created_at DESC);`;

/** Migration 4 — doctor self-edit access: scrypt hash of the edit code, lockout counters, session version. */
const DOCTOR_ACCESS = `
ALTER TABLE dc_cards ADD COLUMN IF NOT EXISTS edit_code_hash text;
ALTER TABLE dc_cards ADD COLUMN IF NOT EXISTS edit_failures integer NOT NULL DEFAULT 0;
ALTER TABLE dc_cards ADD COLUMN IF NOT EXISTS edit_locked_until timestamptz;
ALTER TABLE dc_cards ADD COLUMN IF NOT EXISTS edit_version integer NOT NULL DEFAULT 0;`;

export type Migration = { version: number; name: string; sql: string };
/**
 * Append-only, versions 1..n without gaps. Never edit a released migration — add a new version. Each runs
 * exactly once per database (see applySchema). The baseline is written idempotently because databases
 * created by earlier runtime-DDL releases already have the tables but no version rows yet; later migrations
 * may be non-idempotent (e.g. data transformations) — the engine guarantees single execution.
 */
export const MIGRATIONS: Migration[] = [
  { version: 1, name: 'baseline', sql: BASELINE },
  { version: 2, name: 'retention_runs', sql: RETENTION_RUNS },
  { version: 3, name: 'bookings', sql: BOOKINGS },
  { version: 4, name: 'doctor_access', sql: DOCTOR_ACCESS },
];
/** Latest schema version this code expects. */
export const SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version;
const MIGRATION_LOCK_KEY = 727274; // arbitrary constant shared by every migrator (runtime and scripts/db-migrate.mjs)

/** Versions already recorded in dc_schema_migrations (empty for a database that predates versioning). */
export async function appliedMigrations(query: Query): Promise<number[]> {
  const { rows } = await query(`SELECT to_regclass('dc_schema_migrations') IS NOT NULL AS present`);
  if (!rows[0]?.present) return [];
  return (await query(`SELECT version FROM dc_schema_migrations ORDER BY version`)).rows.map((r) => Number(r.version));
}

/** Runs `fn` inside ONE transaction on ONE connection (BEGIN … COMMIT, ROLLBACK on error). */
export type TransactionRunner = <T>(fn: (query: Query) => Promise<T>) => Promise<T>;
/**
 * Transaction runner for a query function bound to a single session (a pg.Client, a PGlite instance).
 * Never use it with a pool — consecutive pool queries may run on different connections; see db.ts#pgTransaction.
 */
export const singleSessionTransaction = (query: Query): TransactionRunner => async (fn) => {
  await query('BEGIN');
  try { const result = await fn(query); await query('COMMIT'); return result; }
  catch (error) { await query('ROLLBACK').catch(() => undefined); throw error; } // the original error is rethrown
};

export const SCHEMA_AHEAD = 'SCHEMA_AHEAD';
export const MIGRATION_HISTORY_INVALID = 'MIGRATION_HISTORY_INVALID';
/** The code's own list must be 1..n; a database's recorded history must be a prefix of it. */
function checkHistory(recorded: number[], migrations: Migration[]) {
  migrations.forEach((m, i) => {
    if (m.version !== i + 1 || !/^[a-z0-9_]+$/.test(m.name)) throw new Error(`${MIGRATION_HISTORY_INVALID}: code migration list must be versions 1..n with snake_case names (found ${m.version} '${m.name}' at position ${i + 1})`);
  });
  const latest = migrations.length;
  const ahead = recorded.filter((v) => v > latest);
  if (ahead.length) throw new Error(`${SCHEMA_AHEAD}: the database records schema version(s) ${ahead.join(', ')} but this code only knows up to ${latest}. Deploy the newer code instead of migrating backwards.`);
  if (!recorded.every((v, i) => v === i + 1)) throw new Error(`${MIGRATION_HISTORY_INVALID}: recorded versions [${recorded.join(', ')}] are not a contiguous 1..k history. Investigate before migrating.`);
}

/**
 * Applies every pending migration, exactly once, in order — all inside ONE transaction on ONE connection:
 *   1. take a transaction-scoped advisory lock (so concurrent migrators — two cold starts, or the script — queue here),
 *   2. only then read the recorded versions and reject future/unknown or non-contiguous histories,
 *   3. run each pending migration and insert its version row.
 * Everything commits together or rolls back together. A migrator that waited on the lock re-reads the
 * history after the first one committed and finds nothing to do. Transaction-scoped locks also work through
 * PgBouncer transaction pooling (Neon's pooled endpoint).
 */
export async function applySchema(transaction: TransactionRunner, migrations: Migration[] = MIGRATIONS) {
  return transaction(async (query) => {
    await query(`SELECT pg_advisory_xact_lock(${MIGRATION_LOCK_KEY})`);
    await query(`CREATE TABLE IF NOT EXISTS dc_schema_migrations (version integer PRIMARY KEY, name text NOT NULL DEFAULT '', applied_at timestamptz NOT NULL DEFAULT now())`);
    const recorded = (await query(`SELECT version FROM dc_schema_migrations ORDER BY version`)).rows.map((r) => Number(r.version));
    checkHistory(recorded, migrations);
    const pending = migrations.slice(recorded.length);
    for (const migration of pending) {
      await query(migration.sql);
      await query(`INSERT INTO dc_schema_migrations (version, name) VALUES ($1, $2)`, [migration.version, migration.name]);
    }
    return { version: migrations.length, applied: pending.map((m) => m.version) };
  });
}

const COL: Record<string, string> = { doctorNameAr: 'doctor_name_ar', doctorNameEn: 'doctor_name_en', specialty: 'specialty', phone: 'phone', whatsapp: 'whatsapp', email: 'email', clinicAddress: 'clinic_address', mapsUrl: 'maps_url', website: 'website', bio: 'bio', portraitData: 'portrait_data', edition: 'edition', consentProfile: 'consent_profile', consentPhoto: 'consent_photo' };
const PUBLIC_COLS = 'id, token, serial, doctor_name_ar, doctor_name_en, specialty, phone, whatsapp, email, clinic_address, maps_url, website, bio, edition, status, profile_status, print_status, distribution_status, distributed_at, consent_profile, consent_photo, created_at';
const LIST_COLS = PUBLIC_COLS.split(', ').map((c) => `c.${c}`).join(', ');
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : v ? new Date(String(v)).toISOString() : undefined);
type Row = Record<string, unknown>;
type AccessFields = { editCodeHash: string | null; editFailures: number; editLockedUntil: string | null; editVersion: number };
function toStored(r: Row): DoctorCard & { claimPin: string | null; claimFailures: number; claimLockedUntil: string | null } & AccessFields {
  const claimPin = r.claim_pin == null ? null : String(r.claim_pin);
  return {
    id: String(r.id), token: String(r.token), serial: String(r.serial), doctorNameAr: String(r.doctor_name_ar), doctorNameEn: String(r.doctor_name_en), specialty: String(r.specialty), phone: String(r.phone), whatsapp: String(r.whatsapp), email: String(r.email), clinicAddress: String(r.clinic_address), mapsUrl: String(r.maps_url), website: String(r.website), bio: String(r.bio),
    portraitData: r.portrait_data == null ? null : String(r.portrait_data), extras: normalizeExtras(r.extras),
    edition: r.edition as DoctorCard['edition'], status: r.status as DoctorCard['status'], profileStatus: (r.profile_status ?? 'DRAFT') as ProfileStatus, printStatus: (r.print_status ?? 'NOT_PRINTED') as PrintStatus,
    distributionStatus: r.distribution_status as DoctorCard['distributionStatus'], distributedAt: iso(r.distributed_at),
    consentProfile: Boolean(r.consent_profile), consentPhoto: Boolean(r.consent_photo), hasClaimPin: Boolean(claimPin ?? r.has_claim_pin), hasDoctorAccess: Boolean(r.edit_code_hash ?? r.has_doctor_access), createdAt: iso(r.created_at)!,
    claimPin, claimFailures: Number(r.claim_failures ?? 0), claimLockedUntil: iso(r.claim_locked_until) ?? null,
    editCodeHash: r.edit_code_hash == null ? null : String(r.edit_code_hash), editFailures: Number(r.edit_failures ?? 0), editLockedUntil: iso(r.edit_locked_until) ?? null, editVersion: Number(r.edit_version ?? 0),
  };
}
function toCard(r: Row): DoctorCard {
  const { claimPin, claimFailures, claimLockedUntil, editCodeHash, editFailures, editLockedUntil, editVersion, ...card } = toStored(r);
  return card;
}
const adminRow = (r: Row): AdminSummary => ({ id: String(r.id), username: String(r.username), displayName: String(r.display_name), role: r.role as AdminSummary['role'], createdAt: iso(r.created_at)!, disabledAt: iso(r.disabled_at) ?? null });
const adminWithHash = (r: Row) => ({ ...adminRow(r), passwordHash: String(r.password_hash) });
const auditRow = (r: Row): AuditEntry => ({ id: String(r.id), at: iso(r.at)!, actorId: r.actor_id == null ? null : String(r.actor_id), actorName: String(r.actor_name), action: String(r.action), cardId: r.card_id == null ? null : String(r.card_id), cardSerial: r.card_serial == null ? null : String(r.card_serial), details: String(r.details ?? '') });
const consentRow = (r: Row): ConsentEvent => ({ id: String(r.id), at: iso(r.at)!, cardId: String(r.card_id), cardSerial: r.card_serial == null ? '' : String(r.card_serial), kind: r.kind as ConsentEvent['kind'], action: r.action as ConsentEvent['action'], source: r.source as ConsentSource, actorId: r.actor_id == null ? null : String(r.actor_id), actorName: String(r.actor_name), textVersion: String(r.text_version) });
const printJobRow = (r: Row): PrintJob => ({ id: String(r.id), at: iso(r.at)!, actorId: r.actor_id == null ? null : String(r.actor_id), actorName: String(r.actor_name), sheet: String(r.sheet), bleed: Boolean(r.bleed), cropMarks: Boolean(r.crop_marks), note: String(r.note ?? ''), cardTokens: Array.isArray(r.card_tokens) ? r.card_tokens.map(String) : [], status: (String(r.status ?? 'PRINT_INITIATED') as PrintJob['status']) });

/**
 * manageSchema (default true) keeps today's behaviour of a self-provisioning runtime: the first query of each
 * cold start applies pending migrations (one SELECT when there are none). Set it to false once tables are
 * managed by `npm run db:migrate`, so the runtime role needs no DDL rights.
 */
export function createPgStore(query: Query, options: { manageSchema?: boolean; transaction?: TransactionRunner } = {}) {
  const manageSchema = options.manageSchema ?? true;
  // Pools must pass a real per-connection runner (db.ts#pgTransaction); the default suits single-session queries (tests).
  const transaction = options.transaction ?? singleSessionTransaction(query);
  let ready: Promise<unknown> | null = null;
  const init = () => (ready ??= (manageSchema ? applySchema(transaction) : Promise.resolve()).catch((e) => { ready = null; throw e; }));
  const runRow = (r: Row): RetentionRun => ({ id: String(r.id), trigger: r.trigger as RetentionRun['trigger'], dryRun: Boolean(r.dry_run), status: r.status as RetentionRun['status'], startedAt: iso(r.started_at)!, finishedAt: iso(r.finished_at) ?? null, durationMs: r.duration_ms == null ? null : Number(r.duration_ms), affected: r.affected == null ? null : Number(r.affected), error: r.error == null ? null : String(r.error) });

  async function insertAudit(action: string, actor: Actor, cardId: string | null, details: string) {
    await query(`INSERT INTO dc_audit (id, actor_id, actor_name, action, card_id, details) VALUES ($1,$2,$3,$4,$5,$6)`, [randomUUID(), actor?.id ?? null, actor?.name ?? 'النظام', action, cardId, details]);
  }
  async function insertConsentEvents(cardId: string, serial: string, before: { consentProfile: boolean; consentPhoto: boolean }, after: { consentProfile: boolean; consentPhoto: boolean }, source: ConsentSource, actor: Actor) {
    const kinds: { kind: 'PROFILE' | 'PHOTO'; key: 'consentProfile' | 'consentPhoto' }[] = [{ kind: 'PROFILE', key: 'consentProfile' }, { kind: 'PHOTO', key: 'consentPhoto' }];
    for (const { kind, key } of kinds) {
      if (before[key] === after[key]) continue;
      const action = after[key] ? 'GRANT' : 'WITHDRAW';
      await query(`INSERT INTO dc_consent_events (id, card_id, kind, action, source, actor_id, actor_name, text_version) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`, [randomUUID(), cardId, kind, action, source, actor?.id ?? null, consentActorName(actor), CONSENT_TEXT_VERSION]);
      await insertAudit(action === 'GRANT' ? 'CONSENT_GRANTED' : 'CONSENT_WITHDRAWN', actor, cardId, `${kind === 'PROFILE' ? 'بيانات البروفايل' : 'الصورة الشخصية'}: ${action === 'GRANT' ? 'منح' : 'سحب'} الموافقة`);
    }
  }
  async function cardRowByToken(token: string) {
    const { rows } = await query(`SELECT * FROM dc_cards WHERE token = $1`, [token]);
    return rows[0] as Row | undefined;
  }

  return {
    async listCards(): Promise<ListedCard[]> {
      await init();
      const { rows } = await query(`SELECT ${LIST_COLS}, (c.claim_pin IS NOT NULL) AS has_claim_pin, (c.edit_code_hash IS NOT NULL) AS has_doctor_access, (c.portrait_data IS NOT NULL) AS has_portrait, COALESCE((SELECT SUM(count) FROM dc_monthly m WHERE m.card_id = c.id), 0)::int AS scans FROM dc_cards c ORDER BY c.created_at DESC`);
      return rows.map((r) => { const card = toCard(r); return { ...card, portraitData: null, hasPortrait: Boolean(r.has_portrait), scans: Number(r.scans) }; });
    },
    async getAdminCard(token: string) {
      await init();
      const row = await cardRowByToken(token);
      return row ? toCard(row) : null;
    },
    async createCard(input: Create, actor: Actor) {
      await init();
      const prefix = input.edition === 'LIMITED' ? 'AZM-L' : input.edition === 'DEMO' ? 'AZM-D' : 'AZM-S';
      const profileStatus: ProfileStatus = input.profileStatus === 'PUBLISHED' && input.consentProfile ? 'PUBLISHED' : 'DRAFT';
      const { rows } = await query(
        `INSERT INTO dc_cards (id, token, serial, doctor_name_ar, doctor_name_en, specialty, phone, whatsapp, email, clinic_address, maps_url, website, bio, edition, consent_profile, consent_photo, portrait_data, extras, profile_status, print_status)
         VALUES ($1,$2,$3 || lpad(nextval('dc_serial_seq')::text, 3, '0'),$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18::jsonb,$19,'NOT_PRINTED') RETURNING *`,
        [randomUUID(), randomBytes(24).toString('base64url'), prefix, input.doctorNameAr, input.doctorNameEn, input.specialty, input.phone, input.whatsapp, input.email, input.clinicAddress, input.mapsUrl, input.website, input.bio, input.edition, input.consentProfile, input.consentPhoto, input.portraitData, JSON.stringify(input.extras ?? {}), profileStatus]);
      const card = toStored(rows[0]);
      await insertConsentEvents(card.id, card.serial, { consentProfile: false, consentPhoto: false }, { consentProfile: card.consentProfile, consentPhoto: card.consentPhoto }, 'admin-create', actor);
      await insertAudit('CARD_CREATED', actor, card.id, `إنشاء كارت ${card.serial} (${input.edition}) — ${profileStatus === 'PUBLISHED' ? 'منشور' : 'مسودة'}`);
      return toCard(rows[0]);
    },
    async createBlankCards(count: number, actor: Actor) {
      await init();
      const values: string[] = []; const params: unknown[] = []; const pins: string[] = [];
      for (let i = 0; i < count; i += 1) {
        const pin = generateClaimPin();
        pins.push(pin);
        const offset = params.length;
        params.push(randomUUID(), randomBytes(24).toString('base64url'), encryptClaimPin(pin));
        values.push(`($${offset + 1},$${offset + 2},'AZM-S'||lpad(nextval('dc_serial_seq')::text,3,'0'),'','STANDARD','UNCLAIMED','DRAFT','NOT_PRINTED',$${offset + 3})`);
      }
      const { rows } = await query(`INSERT INTO dc_cards (id,token,serial,doctor_name_ar,edition,status,profile_status,print_status,claim_pin) VALUES ${values.join(',')} RETURNING *`, params);
      const cards = rows.map(toCard);
      for (const card of cards) await insertAudit('BLANK_CARDS_CREATED', actor, card.id, `توليد كارت فارغ ${card.serial}`);
      return cards.map((card, index) => ({ ...card, claimPin: pins[index] }));
    },
    async regenerateClaimPin(token: string, actor: Actor) {
      await init();
      const row = await cardRowByToken(token);
      if (!row || row.status !== 'UNCLAIMED') return null;
      const pin = generateClaimPin();
      await query(`UPDATE dc_cards SET claim_pin = $2, claim_failures = 0, claim_locked_until = NULL WHERE token = $1`, [token, encryptClaimPin(pin)]);
      await insertAudit('CLAIM_PIN_RESET', actor, String(row.id), `إعادة توليد كود التفعيل للكارت ${String(row.serial)}`);
      return { pin, serial: String(row.serial) };
    },
    async getUnclaimedCard(token: string) {
      // Read-only: scan accounting lives in recordScan(), called once by the public API route.
      await init();
      const { rows } = await query(`SELECT serial, claim_pin FROM dc_cards WHERE token = $1 AND status = 'UNCLAIMED'`, [token]);
      return rows[0] ? { serial: String(rows[0].serial), pinRequired: rows[0].claim_pin != null } : null;
    },
    async recordScan(token: string) {
      await init();
      const { rows } = await query(`SELECT id FROM dc_cards WHERE token = $1`, [token]);
      if (!rows[0]) return false;
      const id = String(rows[0].id);
      await query(`INSERT INTO dc_monthly (card_id,month,count) VALUES ($1,to_char(now() at time zone 'utc','YYYY-MM'),1) ON CONFLICT (card_id,month) DO UPDATE SET count = dc_monthly.count + 1`, [id]);
      await query(`INSERT INTO dc_scans (card_id) VALUES ($1)`, [id]);
      await query(`DELETE FROM dc_scans WHERE at < now() - interval '60 days'`);
      return true;
    },
    async claimUnclaimedCard(token: string, profile: Omit<DoctorCard, 'id' | 'token' | 'serial' | 'edition' | 'status' | 'distributionStatus' | 'distributedAt' | 'createdAt' | 'consentProfile' | 'profileStatus' | 'printStatus' | 'hasClaimPin' | 'hasDoctorAccess' | 'scans'>, pin: unknown): Promise<ClaimResult> {
      await init();
      const row = await cardRowByToken(token);
      if (!row || row.status !== 'UNCLAIMED') return { ok: false, reason: 'not-found' };
      const lockedUntil = iso(row.claim_locked_until);
      if (lockedUntil && new Date(lockedUntil).getTime() > Date.now()) return { ok: false, reason: 'locked', lockedUntil };
      if (!row.claim_pin) { await insertAudit('CLAIM_FAILED', null, String(row.id), `محاولة تفعيل لكارت ${String(row.serial)} بدون كود تفعيل مُعد`); return { ok: false, reason: 'missing-pin' }; }
      if (!verifyClaimPin(pin, String(row.claim_pin))) {
        // Atomic increment + conditional lockout in a single statement — no lost updates under concurrency.
        await query(
          `UPDATE dc_cards
             SET claim_failures = CASE WHEN claim_failures + 1 >= 8 THEN 0 ELSE claim_failures + 1 END,
                 claim_locked_until = CASE WHEN claim_failures + 1 >= 8 THEN now() + interval '15 minutes' ELSE claim_locked_until END
           WHERE id = $1`, [row.id]);
        await insertAudit('CLAIM_FAILED', null, String(row.id), `كود تفعيل خاطئ للكارت ${String(row.serial)}`);
        return { ok: false, reason: 'pin' };
      }
      const before = { consentProfile: Boolean(row.consent_profile), consentPhoto: Boolean(row.consent_photo) };
      // Activating doctors get their self-edit code at once, so they can keep the profile up to date later.
      const editCode = generateEditCode();
      const { rows } = await query(`UPDATE dc_cards SET doctor_name_ar=$2,doctor_name_en=$3,specialty=$4,phone=$5,whatsapp=$6,email=$7,clinic_address=$8,maps_url=$9,website=$10,bio=$11,portrait_data=$12,consent_photo=$13,extras=$14::jsonb,consent_profile=true,status='ACTIVE',profile_status='PUBLISHED',claim_failures=0,claim_locked_until=NULL,edit_code_hash=$15,edit_failures=0,edit_locked_until=NULL,edit_version=edit_version+1 WHERE id=$1 AND status='UNCLAIMED' RETURNING *`, [row.id, profile.doctorNameAr, profile.doctorNameEn, profile.specialty, profile.phone, profile.whatsapp, profile.email, profile.clinicAddress, profile.mapsUrl, profile.website, profile.bio, profile.portraitData, profile.consentPhoto, JSON.stringify(profile.extras ?? {}), hashEditCode(editCode)]);
      if (!rows[0]) return { ok: false, reason: 'not-found' };
      const card = toStored(rows[0]);
      await insertConsentEvents(card.id, card.serial, before, { consentProfile: true, consentPhoto: card.consentPhoto }, 'doctor-claim', null);
      await insertAudit('CARD_CLAIMED', null, card.id, `الطبيب فعّل الكارت ${card.serial} ونشر البروفايل`);
      return { ok: true, card: toCard(rows[0]), editCode, editVersion: card.editVersion };
    },
    async updateCardDetails(token: string, patch: DetailsPatch, actor: Actor, source: ConsentSource = 'admin-edit'): Promise<{ ok: true; card: DoctorCard } | { ok: false; reason: 'not-found' | 'revoked' }> {
      await init();
      const row = await cardRowByToken(token);
      if (!row) return { ok: false, reason: 'not-found' };
      if (row.status === 'REVOKED') return { ok: false, reason: 'revoked' };
      const sets: string[] = []; const params: unknown[] = [row.id];
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined) continue;
        if (k === 'extras') { params.push(JSON.stringify(v)); sets.push(`extras = $${params.length}::jsonb`); continue; }
        if (!COL[k]) continue;
        params.push(v); sets.push(`${COL[k]} = $${params.length}`);
      }
      if (sets.length) await query(`UPDATE dc_cards SET ${sets.join(', ')} WHERE id = $1`, params);
      const updated = await cardRowByToken(token);
      const card = toStored(updated!);
      if (!card.consentProfile && card.profileStatus === 'PUBLISHED') {
        // Never keep a profile public after consent was withdrawn.
        await query(`UPDATE dc_cards SET profile_status = 'UNPUBLISHED' WHERE id = $1`, [row.id]);
        await insertAudit('PROFILE_UNPUBLISHED', actor, String(row.id), 'سحب موافقة البروفايل — أُلغي النشر تلقائيًا');
      }
      const updatedFinal = await cardRowByToken(token);
      const finalCard = toStored(updatedFinal!);
      await insertConsentEvents(finalCard.id, finalCard.serial, { consentProfile: Boolean(row.consent_profile), consentPhoto: Boolean(row.consent_photo) }, { consentProfile: finalCard.consentProfile, consentPhoto: finalCard.consentPhoto }, source, actor);
      await insertAudit(source === 'doctor-edit' ? 'DOCTOR_UPDATED' : 'CARD_UPDATED', actor, finalCard.id, source === 'doctor-edit' ? `الطبيب عدّل بياناته في الكارت ${finalCard.serial}` : `تعديل بيانات الطبيب في الكارت ${finalCard.serial}`);
      return { ok: true, card: toCard(updatedFinal!) };
    },
    async grantDoctorAccess(token: string, actor: Actor): Promise<{ code: string; serial: string } | null> {
      await init();
      const code = generateEditCode();
      const { rows } = await query(`UPDATE dc_cards SET edit_code_hash = $2, edit_failures = 0, edit_locked_until = NULL, edit_version = edit_version + 1 WHERE token = $1 AND status NOT IN ('UNCLAIMED','REVOKED') RETURNING id, serial`, [token, hashEditCode(code)]);
      if (!rows[0]) return null;
      await insertAudit('DOCTOR_ACCESS_GRANTED', actor, String(rows[0].id), `إصدار كود تعديل للطبيب على الكارت ${String(rows[0].serial)}`);
      return { code, serial: String(rows[0].serial) };
    },
    async revokeDoctorAccess(token: string, actor: Actor): Promise<boolean> {
      await init();
      const { rows } = await query(`UPDATE dc_cards SET edit_code_hash = NULL, edit_failures = 0, edit_locked_until = NULL, edit_version = edit_version + 1 WHERE token = $1 AND edit_code_hash IS NOT NULL RETURNING id, serial`, [token]);
      if (!rows[0]) return false;
      await insertAudit('DOCTOR_ACCESS_REVOKED', actor, String(rows[0].id), `سحب صلاحية تعديل الطبيب على الكارت ${String(rows[0].serial)}`);
      return true;
    },
    async doctorLogin(token: string, code: unknown): Promise<DoctorLoginResult> {
      await init();
      const row = await cardRowByToken(token);
      if (!row || row.status !== 'ACTIVE' || !row.edit_code_hash) return { ok: false, reason: 'unavailable' };
      const lockedUntil = iso(row.edit_locked_until);
      if (lockedUntil && new Date(lockedUntil).getTime() > Date.now()) return { ok: false, reason: 'locked', lockedUntil };
      if (!verifyEditCode(code, String(row.edit_code_hash))) {
        // Atomic increment + conditional lockout in one statement, as for activation PINs.
        await query(
          `UPDATE dc_cards
             SET edit_failures = CASE WHEN edit_failures + 1 >= $2 THEN 0 ELSE edit_failures + 1 END,
                 edit_locked_until = CASE WHEN edit_failures + 1 >= $2 THEN now() + make_interval(mins => $3) ELSE edit_locked_until END
           WHERE id = $1`, [row.id, EDIT_MAX_FAILURES, EDIT_LOCK_MINUTES]);
        await insertAudit('DOCTOR_LOGIN_FAILED', null, String(row.id), `كود تعديل خاطئ للكارت ${String(row.serial)}`);
        return { ok: false, reason: 'code' };
      }
      await query(`UPDATE dc_cards SET edit_failures = 0, edit_locked_until = NULL WHERE id = $1`, [row.id]);
      await insertAudit('DOCTOR_LOGIN', null, String(row.id), `الطبيب دخل لتعديل بيانات الكارت ${String(row.serial)}`);
      return { ok: true, cardId: String(row.id), version: Number(row.edit_version) };
    },
    async getDoctorCard(token: string, cardId: string, version: number): Promise<DoctorCard | null> {
      await init();
      const { rows } = await query(`SELECT * FROM dc_cards WHERE token = $1 AND id::text = $2 AND status = 'ACTIVE' AND edit_code_hash IS NOT NULL AND edit_version = $3`, [token, cardId, version]);
      return rows[0] ? toCard(rows[0]) : null;
    },
    async updateCard(token: string, patch: Partial<Pick<DoctorCard, 'edition' | 'distributionStatus' | 'consentProfile' | 'consentPhoto'>>, actor: Actor = null) {
      await init();
      const row = await cardRowByToken(token);
      if (!row) return null;
      const sets: string[] = []; const params: unknown[] = [row.id];
      for (const [k, v] of Object.entries(patch)) {
        if (v === undefined || !COL[k]) continue;
        params.push(v); sets.push(`${COL[k]} = $${params.length}`);
      }
      if (patch.distributionStatus) sets.push(patch.distributionStatus === 'DISTRIBUTED' ? 'distributed_at = now()' : 'distributed_at = NULL');
      if (sets.length) await query(`UPDATE dc_cards SET ${sets.join(', ')} WHERE id = $1`, params);
      const updated = await cardRowByToken(token);
      const card = toStored(updated!);
      await insertConsentEvents(card.id, card.serial, { consentProfile: Boolean(row.consent_profile), consentPhoto: Boolean(row.consent_photo) }, { consentProfile: card.consentProfile, consentPhoto: card.consentPhoto }, 'admin-edit', actor);
      return toCard(updated!);
    },
    async setCardStatus(token: string, status: 'SUSPENDED' | 'ACTIVE', actor: Actor) {
      await init();
      const row = await cardRowByToken(token);
      if (!row || row.status === 'REVOKED' || row.status === 'UNCLAIMED') return null;
      await query(`UPDATE dc_cards SET status = $2 WHERE token = $1`, [token, status]);
      await insertAudit(status === 'SUSPENDED' ? 'CARD_SUSPENDED' : 'CARD_REACTIVATED', actor, String(row.id), status === 'SUSPENDED' ? `إيقاف الكارت ${String(row.serial)}` : `إعادة تفعيل الكارت ${String(row.serial)}`);
      return toCard((await cardRowByToken(token))!);
    },
    async revokeCard(token: string, actor: Actor) {
      await init();
      const row = await cardRowByToken(token);
      if (!row || row.status === 'REVOKED') return null;
      await query(`UPDATE dc_cards SET status = 'REVOKED', profile_status = 'UNPUBLISHED' WHERE token = $1`, [token]);
      await insertAudit('CARD_REVOKED', actor, String(row.id), `إلغاء الكارت ${String(row.serial)} نهائيًا وإخفاء البروفايل`);
      return toCard((await cardRowByToken(token))!);
    },
    async setProfileStatus(token: string, profileStatus: ProfileStatus, actor: Actor) {
      await init();
      const row = await cardRowByToken(token);
      if (!row || row.status === 'REVOKED') return null;
      if (profileStatus === 'PUBLISHED' && !row.consent_profile) return { ok: false as const, reason: 'consent-required' as const };
      await query(`UPDATE dc_cards SET profile_status = $2 WHERE token = $1`, [token, profileStatus]);
      await insertAudit(profileStatus === 'PUBLISHED' ? 'PROFILE_PUBLISHED' : profileStatus === 'UNPUBLISHED' ? 'PROFILE_UNPUBLISHED' : 'PROFILE_DRAFTED', actor, String(row.id), `تغيير حالة نشر بروفايل الكارت ${String(row.serial)} إلى ${profileStatus}`);
      return { ok: true as const, card: toCard((await cardRowByToken(token))!) };
    },
    async setPrintStatus(token: string, printStatus: PrintStatus, actor: Actor) {
      await init();
      const row = await cardRowByToken(token);
      if (!row) return null;
      await query(`UPDATE dc_cards SET print_status = $2 WHERE token = $1`, [token, printStatus]);
      await insertAudit('PRINT_STATUS', actor, String(row.id), `حالة الطباعة للكارت ${String(row.serial)}: ${printStatus}`);
      return toCard((await cardRowByToken(token))!);
    },
    async setDistributionStatus(token: string, distributionStatus: 'DISTRIBUTED' | 'NOT_DISTRIBUTED', actor: Actor) {
      await init();
      const row = await cardRowByToken(token);
      if (!row) return null;
      await query(`UPDATE dc_cards SET distribution_status = $2, distributed_at = ${distributionStatus === 'DISTRIBUTED' ? 'now()' : 'NULL'} WHERE token = $1`, [token, distributionStatus]);
      await insertAudit(distributionStatus === 'DISTRIBUTED' ? 'CARD_DISTRIBUTED' : 'CARD_UNDISTRIBUTED', actor, String(row.id), distributionStatus === 'DISTRIBUTED' ? `تسجيل تسليم الكارت ${String(row.serial)}` : `إلغاء تسجيل تسليم الكارت ${String(row.serial)}`);
      return toCard((await cardRowByToken(token))!);
    },
    async getCardForPrint(token: string) {
      await init();
      // Production print only: UNCLAIMED blanks (activation PIN on the card) or ACTIVE + PUBLISHED profiles.
      const row = await cardRowByToken(token);
      if (!row || row.status === 'REVOKED') return null;
      const printable = row.status === 'UNCLAIMED' || (row.status === 'ACTIVE' && row.profile_status === 'PUBLISHED');
      if (!printable) return null;
      const c = toStored(row);
      return { doctorNameAr: c.doctorNameAr, doctorNameEn: c.doctorNameEn, specialty: c.specialty, serial: c.serial, token: c.token, edition: c.edition, status: c.status, profileStatus: c.profileStatus, portraitData: c.consentPhoto ? c.portraitData : null, claimPin: c.status === 'UNCLAIMED' ? decryptClaimPin(c.claimPin) : null };
    },
    async getPublicCardSnapshot(token: string) {
      await init();
      const { rows } = await query(`SELECT * FROM dc_cards WHERE token = $1 AND status = 'ACTIVE' AND consent_profile AND profile_status = 'PUBLISHED'`, [token]);
      return rows[0] ? toCard(rows[0]) : null;
    },
    /** Deletes detailed scan events older than 60 days (monthly aggregates are kept); returns how many were removed. */
    async cleanupExpiredScans(): Promise<number> {
      await init();
      const { rows } = await query(`WITH deleted AS (DELETE FROM dc_scans WHERE at < now() - interval '60 days' RETURNING 1) SELECT count(*)::int AS n FROM deleted`);
      return Number(rows[0]?.n ?? 0);
    },
    /** Permanent delete: scans, monthly totals and consent events cascade; audit rows stay (card_id → NULL). One statement = atomic. */
    async createBooking(token: string, input: BookingInput): Promise<Booking | null> {
      await init();
      const row = await cardRowByToken(token);
      if (!row || row.status !== 'ACTIVE' || !row.consent_profile || row.profile_status !== 'PUBLISHED') return null;
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const code = bookingCode();
        const { rows } = await query(
          `INSERT INTO dc_bookings (id, card_id, code, patient_name, patient_phone, booking_date, booking_time, note)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (code) DO NOTHING RETURNING id, created_at`,
          [randomUUID(), row.id, code, input.patientName, input.patientPhone, input.date, input.time, input.note],
        );
        if (!rows[0]) continue;
        await insertAudit('BOOKING_REQUESTED', null, String(row.id), `طلب حجز ${code} ليوم ${input.date} الساعة ${input.time}`);
        return { id: String(rows[0].id), code, cardId: String(row.id), ...input, createdAt: iso(rows[0].created_at)! };
      }
      throw new Error('Could not allocate a booking code');
    },
    async listBookings(token: string, limit = 20): Promise<Booking[]> {
      await init();
      const { rows } = await query(
        `SELECT b.*, to_char(b.booking_date, 'YYYY-MM-DD') AS day FROM dc_bookings b JOIN dc_cards c ON c.id = b.card_id
         WHERE c.token = $1 ORDER BY b.created_at DESC LIMIT $2`,
        [token, Math.min(Math.max(limit, 1), 100)],
      );
      return rows.map((r) => ({ id: String(r.id), code: String(r.code), cardId: String(r.card_id), patientName: String(r.patient_name), patientPhone: String(r.patient_phone), date: String(r.day), time: String(r.booking_time), note: String(r.note ?? ''), createdAt: iso(r.created_at)! }));
    },
    async deleteCard(token: string, actor: Actor): Promise<{ serial: string } | null> {
      await init();
      const { rows } = await query(
        `WITH gone AS (DELETE FROM dc_cards WHERE token = $1 RETURNING serial),
              logged AS (INSERT INTO dc_audit (id, actor_id, actor_name, action, card_id, details)
                         SELECT $2, $3, $4, 'CARD_DELETED', NULL, 'حذف الكارت ' || serial || ' نهائيًا مع سجلات المسح والموافقات' FROM gone)
         SELECT serial FROM gone`,
        [token, randomUUID(), actor?.id ?? null, actor?.name ?? 'النظام'],
      );
      return rows[0] ? { serial: String(rows[0].serial) } : null;
    },
    /** Non-destructive: how many scan events a retention run would delete right now. */
    async countExpiredScans(): Promise<number> {
      await init();
      const { rows } = await query(`SELECT count(*)::int AS n FROM dc_scans WHERE at < now() - interval '60 days'`);
      return Number(rows[0]?.n ?? 0);
    },
    /** Booking requests whose appointment (clinic-local date) is older than BOOKING_RETENTION_DAYS. */
    async countExpiredBookings(): Promise<number> {
      await init();
      const { rows } = await query(`SELECT count(*)::int AS n FROM dc_bookings WHERE booking_date < $1::date`, [bookingRetentionCutoff()]);
      return Number(rows[0]?.n ?? 0);
    },
    async cleanupExpiredBookings(): Promise<number> {
      await init();
      const { rows } = await query(`WITH gone AS (DELETE FROM dc_bookings WHERE booking_date < $1::date RETURNING 1) SELECT count(*)::int AS n FROM gone`, [bookingRetentionCutoff()]);
      return Number(rows[0]?.n ?? 0);
    },
    async startRetentionRun(trigger: RetentionTrigger, dryRun: boolean): Promise<RetentionRun> {
      await init();
      const { rows } = await query(`INSERT INTO dc_retention_runs (id, trigger, dry_run, status) VALUES ($1,$2,$3,'STARTED') RETURNING *`, [randomUUID(), trigger, dryRun]);
      return runRow(rows[0]);
    },
    async finishRetentionRun(id: string, outcome: RetentionOutcome): Promise<RetentionRun> {
      await init();
      const { rows } = await query(
        `UPDATE dc_retention_runs SET status = $2, finished_at = now(), duration_ms = (EXTRACT(EPOCH FROM (now() - started_at)) * 1000)::int, affected = $3, error = $4
         WHERE id = $1 AND status = 'STARTED' RETURNING *`,
        [id, outcome.status, outcome.status === 'SUCCEEDED' ? outcome.affected : null, outcome.status === 'FAILED' ? outcome.error : null],
      );
      if (!rows[0]) throw new Error(`Retention run ${id} is not open`);
      return runRow(rows[0]);
    },
    async retentionOverview(): Promise<RetentionOverview> {
      await init();
      const pick = async (where: string) => { const { rows } = await query(`SELECT * FROM dc_retention_runs WHERE ${where} ORDER BY started_at DESC LIMIT 1`); return rows[0] ? runRow(rows[0]) : null; };
      const [lastSuccess, lastDryRun, lastFailure, lastStuck] = await Promise.all([
        pick(`status = 'SUCCEEDED' AND NOT dry_run`), pick(`status = 'SUCCEEDED' AND dry_run`), pick(`status = 'FAILED'`),
        pick(`status = 'STARTED' AND started_at < now() - interval '${RETENTION_STUCK_MINUTES} minutes'`),
      ]);
      return { lastSuccess, lastDryRun, lastFailure, lastStuck };
    },

    // ---------- admins ----------
    async countAdmins() { await init(); const { rows } = await query(`SELECT count(*)::int AS n FROM dc_admins`); return Number(rows[0].n); },
    async listAdmins(): Promise<AdminSummary[]> { await init(); const { rows } = await query(`SELECT * FROM dc_admins ORDER BY created_at ASC`); return rows.map(adminRow); },
    async findAdminByUsername(username: string) { await init(); const { rows } = await query(`SELECT * FROM dc_admins WHERE username = $1`, [username.trim().toLowerCase()]); return rows[0] ? adminWithHash(rows[0]) : null; },
    async createAdmin(input: { username: string; displayName: string; role: 'OWNER' | 'OPERATOR'; password: string }, actor: Actor): Promise<AdminSummary | null> {
      await init();
      const username = input.username.trim().toLowerCase();
      if (!/^[a-z0-9._-]{3,40}$/.test(username)) return null;
      const existing = await query(`SELECT id FROM dc_admins WHERE username = $1`, [username]);
      if (existing.rows[0]) return null;
      const { rows } = await query(`INSERT INTO dc_admins (id, username, display_name, role, password_hash) VALUES ($1,$2,$3,$4,$5) RETURNING *`, [randomUUID(), username, input.displayName.trim().slice(0, 80) || username, input.role, hashPassword(input.password)]);
      await insertAudit('ADMIN_CREATED', actor, null, `إضافة المستخدم الإداري ${username} بدور ${input.role}`);
      return adminRow(rows[0]);
    },
    async setAdminDisabled(id: string, disabled: boolean, actor: Actor): Promise<DisableResult> {
      await init();
      const { rows } = await query(`SELECT * FROM dc_admins WHERE id = $1`, [id]);
      const row = rows[0];
      if (!row) return { ok: false, reason: 'not-found' };
      if (disabled && row.role === 'OWNER') {
        const owners = await query(`SELECT count(*)::int AS n FROM dc_admins WHERE role = 'OWNER' AND disabled_at IS NULL`);
        if (Number(owners.rows[0].n) <= 1) return { ok: false, reason: 'last-owner' };
      }
      await query(`UPDATE dc_admins SET disabled_at = ${disabled ? 'now()' : 'NULL'} WHERE id = $1`, [id]);
      await insertAudit(disabled ? 'ADMIN_DISABLED' : 'ADMIN_ENABLED', actor, null, `${disabled ? 'إيقاف' : 'إعادة تفعيل'} المستخدم ${String(row.username)}`);
      const updated = await query(`SELECT * FROM dc_admins WHERE id = $1`, [id]);
      return { ok: true, admin: adminRow(updated.rows[0]) };
    },
    async verifyAdminCredentials(username: string, password: string): Promise<AdminSummary | null> {
      await init();
      const { rows } = await query(`SELECT * FROM dc_admins WHERE username = $1`, [username.trim().toLowerCase()]);
      const row = rows[0];
      if (!row || row.disabled_at) return null;
      return verifyPassword(password, String(row.password_hash)) ? adminRow(row) : null;
    },
    async recordAdminLogin(admin: AdminSummary | null, username: string, success: boolean) {
      await init();
      await insertAudit(success ? 'ADMIN_LOGIN' : 'ADMIN_LOGIN_FAILED', admin ? { id: admin.id, name: admin.displayName, role: admin.role } : null, null, success ? `تسجيل دخول ${admin!.username}` : `فشل دخول للحساب ${username.slice(0, 40)}`);
    },

    // ---------- audit & consents ----------
    async listAudit(limit = 100) {
      await init();
      const { rows } = await query(`SELECT a.*, c.serial AS card_serial FROM dc_audit a LEFT JOIN dc_cards c ON c.id = a.card_id ORDER BY a.at DESC LIMIT $1`, [Math.min(Math.max(limit, 1), 250)]);
      return rows.map(auditRow);
    },
    async lastAudit(actions: string[]) {
      await init();
      const { rows } = await query(`SELECT a.*, c.serial AS card_serial FROM dc_audit a LEFT JOIN dc_cards c ON c.id = a.card_id WHERE a.action = ANY($1::text[]) ORDER BY a.at DESC LIMIT 1`, [actions]);
      return rows[0] ? auditRow(rows[0]) : null;
    },
    async listConsents(cardId: string): Promise<ConsentEvent[]> {
      await init();
      const { rows } = await query(`SELECT e.*, c.serial AS card_serial FROM dc_consent_events e LEFT JOIN dc_cards c ON c.id = e.card_id WHERE e.card_id = $1 ORDER BY e.at ASC`, [cardId]);
      return rows.map(consentRow);
    },
    async recordAudit(action: string, actor: Actor, details: string, cardToken?: string) {
      await init();
      const row = cardToken ? await cardRowByToken(cardToken) : undefined;
      await insertAudit(action, actor, row ? String(row.id) : null, details);
    },
    async recordPrintJob(input: { cardTokens: string[]; sheet: string; bleed: boolean; cropMarks: boolean; note: string }, actor: Actor) {
      await init();
      const { rows } = await query(`INSERT INTO dc_print_jobs (id, actor_id, actor_name, sheet, bleed, crop_marks, note, card_tokens, status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,'PRINT_INITIATED') RETURNING *`, [randomUUID(), actor?.id ?? null, actor?.name ?? 'النظام', input.sheet, input.bleed, input.cropMarks, input.note.slice(0, 200), JSON.stringify(input.cardTokens)]);
      if (input.cardTokens.length) await query(`UPDATE dc_cards SET print_status = 'READY_FOR_PRINT' WHERE token = ANY($1::text[])`, [input.cardTokens]);
      await insertAudit('PRINT_JOB', actor, null, `تسجيل بدء طباعة (${input.sheet}) لعدد ${input.cardTokens.length} كارت — بانتظار تأكيد اكتمال الطباعة`);
      return printJobRow(rows[0]);
    },
    async confirmPrintJob(cardTokens: string[], actor: Actor) {
      await init();
      const tokens = cardTokens.slice(0, 250);
      const tokensJson = JSON.stringify(tokens);
      if (tokens.length) await query(`UPDATE dc_cards SET print_status = 'PRINTED' WHERE token = ANY($1::text[]) AND print_status = 'READY_FOR_PRINT'`, [tokens]);
      // Close the latest PRINT_INITIATED jobs fully contained in the confirmed set.
      const closed = await query(
        `UPDATE dc_print_jobs SET status = 'PRINTED'
          WHERE status = 'PRINT_INITIATED'
            AND card_tokens <@ $1::jsonb
          RETURNING id`, [tokensJson]);
      await insertAudit('PRINT_CONFIRMED', actor, null, `تأكيد اكتمال الطباعة لـ ${tokens.length} كارت — وظائف الطباعة المغلقة: ${closed.rows.length}`);
      return { marked: tokens.length, jobsClosed: closed.rows.length };
    },
    async isAdminActive(id: string) {
      await init();
      const { rows } = await query(`SELECT disabled_at FROM dc_admins WHERE id = $1`, [id]);
      return Boolean(rows[0]) && rows[0].disabled_at == null;
    },
    async importCards(rows: { doctorNameAr: string; doctorNameEn: string; specialty: string; phone: string; whatsapp: string; email: string; clinicAddress: string; website: string; mapsUrl: string; bio: string }[], actor: Actor) {
      await init();
      const created: DoctorCard[] = [];
      for (const row of rows) {
        const { rows: inserted } = await query(
          `INSERT INTO dc_cards (id, token, serial, doctor_name_ar, doctor_name_en, specialty, phone, whatsapp, email, clinic_address, maps_url, website, bio, edition, consent_profile, consent_photo, extras, profile_status, print_status)
           VALUES ($1,$2,'AZM-S'||lpad(nextval('dc_serial_seq')::text,3,'0'),$3,$4,$5,$6,$7,$8,$9,$10,$11,'','STANDARD',false,false,'{}'::jsonb,'DRAFT','NOT_PRINTED') RETURNING *`,
          [randomUUID(), randomBytes(24).toString('base64url'), row.doctorNameAr, row.doctorNameEn, row.specialty, row.phone, row.whatsapp, row.email, row.clinicAddress, row.website, row.mapsUrl]);
        const card = toCard(inserted[0]);
        created.push(card);
        await insertAudit('CARDS_IMPORTED', actor, card.id, `استيراد ${card.serial} كمسودة بدون نشر`);
      }
      return created;
    },
    async getAnalytics(): Promise<AnalyticsSummary> {
      await init();
      const { rows } = await query(`SELECT
        (SELECT count(*)::int FROM dc_cards) AS total_cards,
        (SELECT count(*)::int FROM dc_cards WHERE status = 'UNCLAIMED') AS unclaimed_cards,
        (SELECT count(*)::int FROM dc_cards WHERE status = 'ACTIVE') AS active_cards,
        (SELECT count(*)::int FROM dc_cards WHERE status = 'SUSPENDED') AS suspended_cards,
        (SELECT count(*)::int FROM dc_cards WHERE status = 'REVOKED') AS revoked_cards,
        (SELECT count(*)::int FROM dc_cards WHERE status = 'ACTIVE' AND profile_status = 'PUBLISHED') AS published_cards,
        (SELECT count(*)::int FROM dc_cards WHERE distribution_status = 'DISTRIBUTED') AS distributed_cards,
        COALESCE((SELECT SUM(count)::int FROM dc_monthly), 0) AS total_scans,
        COALESCE((SELECT SUM(count)::int FROM dc_monthly WHERE month = to_char(now() at time zone 'utc','YYYY-MM')), 0) AS scans_this_month`);
      const t = rows[0];
      const monthly = (await query(`SELECT month, SUM(count)::int AS count FROM dc_monthly GROUP BY month ORDER BY month DESC LIMIT 12`)).rows.map((r) => ({ month: String(r.month), count: Number(r.count) })).reverse();
      const top = (await query(`SELECT c.serial, COALESCE(NULLIF(c.doctor_name_ar,''), c.serial) AS name, SUM(m.count)::int AS scans FROM dc_monthly m JOIN dc_cards c ON c.id = m.card_id GROUP BY c.id, c.serial, c.doctor_name_ar ORDER BY scans DESC LIMIT 5`)).rows.map((r) => ({ serial: String(r.serial), name: String(r.name), scans: Number(r.scans) }));
      return { totalCards: Number(t.total_cards), unclaimedCards: Number(t.unclaimed_cards), activeCards: Number(t.active_cards), suspendedCards: Number(t.suspended_cards), revokedCards: Number(t.revoked_cards), publishedCards: Number(t.published_cards), distributedCards: Number(t.distributed_cards), totalScans: Number(t.total_scans), scansThisMonth: Number(t.scans_this_month), monthly, topCards: top };
    },
  };
}
