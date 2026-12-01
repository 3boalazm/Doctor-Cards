import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import { emptyExtras, normalizeExtras, type ProfileExtras } from './profile-extras';
import { generateClaimPin, encryptClaimPin, decryptClaimPin, verifyClaimPin } from './claim-pin';
import { CONSENT_TEXT_VERSION, consentActorName, type Actor, type ConsentEvent, type ConsentSource } from './consent';
import type { AuditEntry } from './audit';
import { hashPassword, verifyPassword } from './passwords';
import { RETENTION_STUCK_MINUTES, type RetentionOutcome, type RetentionOverview, type RetentionRun, type RetentionTrigger } from './retention';
import { bookingCode, bookingRetentionCutoff, type Booking, type BookingInput } from './booking';
import { EDIT_LOCK_MINUTES, EDIT_MAX_FAILURES, generateEditCode, hashEditCode, verifyEditCode } from './doctor-access';

export type ProfileStatus = 'DRAFT' | 'PUBLISHED' | 'UNPUBLISHED';
export type PrintStatus = 'NOT_PRINTED' | 'READY_FOR_PRINT' | 'PRINTED';
export type CardStatus = 'UNCLAIMED' | 'ACTIVE' | 'SUSPENDED' | 'REVOKED';

export type DoctorCard = {
  id: string;
  doctorNameAr: string;
  doctorNameEn: string;
  specialty: string;
  phone: string;
  whatsapp: string;
  email: string;
  clinicAddress: string;
  mapsUrl: string;
  website: string;
  bio: string;
  portraitData: string | null;
  extras: ProfileExtras;
  serial: string;
  token: string;
  edition: 'STANDARD' | 'LIMITED' | 'DEMO';
  status: CardStatus;
  /** Public profile visibility, independent of the physical card lifecycle. */
  profileStatus: ProfileStatus;
  /** Print lifecycle of the physical card. */
  printStatus: PrintStatus;
  distributionStatus: 'NOT_DISTRIBUTED' | 'DISTRIBUTED';
  distributedAt?: string;
  consentProfile: boolean;
  consentPhoto: boolean;
  /** True when an activation PIN is set. The PIN itself is never exposed by list APIs. */
  hasClaimPin: boolean;
  /** True when the doctor holds a self-edit code for this card. The code itself is never stored in clear. */
  hasDoctorAccess: boolean;
  createdAt: string;
};
/** Card row as the management UI lists it: no portrait bytes, per-card scan totals. */
export type ListedCard = Omit<DoctorCard, 'portraitData'> & { portraitData: null; hasPortrait: boolean; scans: number };
export type StoredAdmin = { id: string; username: string; displayName: string; role: 'OWNER' | 'OPERATOR'; passwordHash: string; createdAt: string; disabledAt: string | null };
export type AdminSummary = Omit<StoredAdmin, 'passwordHash'>;
export type PrintJob = { id: string; at: string; actorId: string | null; actorName: string; sheet: string; bleed: boolean; cropMarks: boolean; note: string; cardTokens: string[]; status: 'PRINT_INITIATED' | 'PRINTED' };
export type MonthlyScans = { month: string; count: number };
export type AnalyticsSummary = {
  totalCards: number; unclaimedCards: number; activeCards: number; suspendedCards: number; revokedCards: number;
  publishedCards: number; distributedCards: number; totalScans: number; scansThisMonth: number;
  monthly: MonthlyScans[]; topCards: { serial: string; name: string; scans: number }[];
};
type ScanEvent = { cardId: string; at: string };
type DoctorAccessFields = { editCodeHash: string | null; editFailures: number; editLockedUntil: string | null; editVersion: number };
type StoredCard = Omit<DoctorCard, 'hasClaimPin' | 'hasDoctorAccess'> & { claimPin: string | null; claimFailures: number; claimLockedUntil: string | null } & DoctorAccessFields;
const noDoctorAccess = (): DoctorAccessFields => ({ editCodeHash: null, editFailures: 0, editLockedUntil: null, editVersion: 0 });
type Store = { cards: StoredCard[]; scans: ScanEvent[]; monthly: Record<string, number>; admins: StoredAdmin[]; consents: ConsentEvent[]; audit: AuditEntry[]; printJobs: PrintJob[]; retentionRuns: RetentionRun[]; bookings: Booking[] };

// DC_DATA_DIR lets browser E2E runs use a fresh, throwaway store (tests/e2e); default is ./.data for local dev.
const dataDir = process.env.DC_DATA_DIR ? path.resolve(process.env.DC_DATA_DIR) : path.join(process.cwd(), '.data');
const dataFile = path.join(dataDir, 'store.json');
let writeQueue: Promise<unknown> = Promise.resolve();

// P1 local development adapter only. Production uses PostgreSQL (store-pg.ts); see docs/audit-remediation.md.
const emptyStore = (): Store => ({ cards: [], scans: [], monthly: {}, admins: [], consents: [], audit: [], printJobs: [], retentionRuns: [], bookings: [] });

async function readStore(): Promise<Store> {
  try {
    const raw = JSON.parse(await readFile(dataFile, 'utf8')) as Partial<Store>;
    const cards = (raw.cards ?? []).map((card) => {
      const status = (card.status ?? 'ACTIVE') as CardStatus;
      const consentProfile = Boolean(card.consentProfile);
      return {
        ...card,
        status,
        // Legacy rows have no lifecycle separation; derive a coherent default.
        profileStatus: (card.profileStatus as ProfileStatus | undefined) ?? (status === 'ACTIVE' && consentProfile ? 'PUBLISHED' : 'DRAFT'),
        printStatus: (card.printStatus as PrintStatus | undefined) ?? 'NOT_PRINTED',
        portraitData: card.portraitData ?? null,
        extras: normalizeExtras(card.extras),
        distributionStatus: card.distributionStatus ?? 'NOT_DISTRIBUTED',
        claimPin: card.claimPin ?? null,
        claimFailures: card.claimFailures ?? 0,
        claimLockedUntil: card.claimLockedUntil ?? null,
        editCodeHash: card.editCodeHash ?? null,
        editFailures: card.editFailures ?? 0,
        editLockedUntil: card.editLockedUntil ?? null,
        editVersion: card.editVersion ?? 0,
      };
    });
    return { cards, scans: raw.scans ?? [], monthly: raw.monthly ?? {}, admins: raw.admins ?? [], consents: raw.consents ?? [], audit: raw.audit ?? [], printJobs: raw.printJobs ?? [], retentionRuns: raw.retentionRuns ?? [], bookings: raw.bookings ?? [] };
  } catch { return emptyStore(); }
}
async function writeStore(store: Store) {
  await mkdir(dataDir, { recursive: true });
  const temp = `${dataFile}.${randomUUID()}.tmp`;
  await writeFile(temp, JSON.stringify(store, null, 2), 'utf8');
  // On Windows, replacing a file that a concurrent request is reading fails transiently with EPERM/EBUSY/EACCES.
  for (let attempt = 1; ; attempt++) {
    try { await rename(temp, dataFile); return; }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (attempt >= 10 || !(code === 'EPERM' || code === 'EBUSY' || code === 'EACCES')) throw error;
      await new Promise((resolve) => setTimeout(resolve, 10 * attempt));
    }
  }
}
async function mutate<T>(fn: (store: Store) => T | Promise<T>): Promise<T> {
  let resolve!: (value: T) => void; let reject!: (reason?: unknown) => void;
  const result = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  writeQueue = writeQueue.then(async () => {
    try { const store = await readStore(); const value = await fn(store); await writeStore(store); resolve(value); }
    catch (error) { reject(error); }
  });
  await result; return result;
}

const publicCard = (card: StoredCard): DoctorCard => {
  const { claimPin, claimFailures, claimLockedUntil, editCodeHash, editFailures, editLockedUntil, editVersion, ...rest } = card;
  return { ...rest, hasClaimPin: Boolean(claimPin), hasDoctorAccess: Boolean(editCodeHash) };
};
const adminSummary = ({ passwordHash, ...admin }: StoredAdmin): AdminSummary => admin;
function auditEntry(store: Store, action: string, actor: Actor, card: StoredCard | null, details: string): AuditEntry {
  const entry: AuditEntry = { id: randomUUID(), at: new Date().toISOString(), actorId: actor?.id ?? null, actorName: actor?.name ?? (card && !actor ? 'الطبيب / النظام' : 'النظام'), action, cardId: card?.id ?? null, cardSerial: card?.serial ?? null, details };
  store.audit.push(entry);
  return entry;
}
function consentEvents(store: Store, card: StoredCard, before: { consentProfile: boolean; consentPhoto: boolean }, source: ConsentSource, actor: Actor) {
  const after = { consentProfile: card.consentProfile, consentPhoto: card.consentPhoto };
  const kinds: { kind: 'PROFILE' | 'PHOTO'; key: 'consentProfile' | 'consentPhoto' }[] = [{ kind: 'PROFILE', key: 'consentProfile' }, { kind: 'PHOTO', key: 'consentPhoto' }];
  for (const { kind, key } of kinds) {
    if (before[key] === after[key]) continue;
    const action = after[key] ? 'GRANT' : 'WITHDRAW';
    store.consents.push({ id: randomUUID(), at: new Date().toISOString(), cardId: card.id, cardSerial: card.serial, kind, action, source, actorId: actor?.id ?? null, actorName: consentActorName(actor), textVersion: CONSENT_TEXT_VERSION });
    auditEntry(store, action === 'GRANT' ? 'CONSENT_GRANTED' : 'CONSENT_WITHDRAWN', actor, card, `${kind === 'PROFILE' ? 'بيانات البروفايل' : 'الصورة الشخصية'}: ${action === 'GRANT' ? 'منح' : 'سحب'} الموافقة`);
  }
}
/** Monotonic per-prefix serial allocation (unique even after dev-data cleanup). */
function nextSerial(store: Store, prefix: string) {
  let max = 0;
  for (const card of store.cards) {
    if (!card.serial.startsWith(prefix)) continue;
    const value = Number(card.serial.slice(prefix.length));
    if (Number.isFinite(value) && value > max) max = value;
  }
  return `${prefix}${String(max + 1).padStart(3, '0')}`;
}
function totalScans(store: Store) {
  return Object.values(store.monthly).reduce((sum, count) => sum + count, 0);
}
const currentMonth = () => new Date().toISOString().slice(0, 7);
function scanSummary(store: Store, cardId: string) {
  return Object.entries(store.monthly).filter(([key]) => key.startsWith(`${cardId}:`)).reduce((sum, [, count]) => sum + count, 0);
}
export const SCAN_RETENTION_DAYS = 60;
const retentionCutoff = (now = Date.now()) => now - SCAN_RETENTION_DAYS * 24 * 60 * 60 * 1000;
/** Drops detailed scan events older than the retention window; returns how many were removed. */
function pruneEvents(store: Store, now = Date.now()) {
  const cutoff = retentionCutoff(now);
  const before = store.scans.length;
  store.scans = store.scans.filter((event) => new Date(event.at).getTime() >= cutoff);
  return before - store.scans.length;
}
export async function cleanupExpiredScans(): Promise<number> {
  return mutate((store) => pruneEvents(store));
}
/** Non-destructive: how many scan events a retention run would delete right now. */
export async function countExpiredScans(): Promise<number> {
  const store = await readStore();
  const cutoff = retentionCutoff();
  return store.scans.filter((event) => new Date(event.at).getTime() < cutoff).length;
}
/** Booking requests whose appointment was more than BOOKING_RETENTION_DAYS ago. */
export async function countExpiredBookings(): Promise<number> {
  const cutoff = bookingRetentionCutoff();
  return (await readStore()).bookings.filter((item) => item.date < cutoff).length;
}
export async function cleanupExpiredBookings(): Promise<number> {
  const cutoff = bookingRetentionCutoff();
  return mutate((store) => { const before = store.bookings.length; store.bookings = store.bookings.filter((item) => item.date >= cutoff); return before - store.bookings.length; });
}
/** Durable retention-run record (see src/lib/retention.ts). Keeps the latest 200 runs. */
export async function startRetentionRun(trigger: RetentionTrigger, dryRun: boolean): Promise<RetentionRun> {
  return mutate((store) => {
    const run: RetentionRun = { id: randomUUID(), trigger, dryRun, status: 'STARTED', startedAt: new Date().toISOString(), finishedAt: null, durationMs: null, affected: null, error: null };
    store.retentionRuns = [...store.retentionRuns, run].slice(-200);
    return run;
  });
}
export async function finishRetentionRun(id: string, outcome: RetentionOutcome): Promise<RetentionRun> {
  return mutate((store) => {
    const run = store.retentionRuns.find((item) => item.id === id && item.status === 'STARTED');
    if (!run) throw new Error(`Retention run ${id} is not open`);
    const finishedAt = new Date();
    Object.assign(run, {
      status: outcome.status, finishedAt: finishedAt.toISOString(), durationMs: finishedAt.getTime() - new Date(run.startedAt).getTime(),
      affected: outcome.status === 'SUCCEEDED' ? outcome.affected : null, error: outcome.status === 'FAILED' ? outcome.error : null,
    });
    return { ...run };
  });
}
export async function retentionOverview(): Promise<RetentionOverview> {
  const runs = (await readStore()).retentionRuns.slice().sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  const stuckBefore = Date.now() - RETENTION_STUCK_MINUTES * 60 * 1000;
  return {
    lastSuccess: runs.find((run) => run.status === 'SUCCEEDED' && !run.dryRun) ?? null,
    lastDryRun: runs.find((run) => run.status === 'SUCCEEDED' && run.dryRun) ?? null,
    lastFailure: runs.find((run) => run.status === 'FAILED') ?? null,
    lastStuck: runs.find((run) => run.status === 'STARTED' && new Date(run.startedAt).getTime() < stuckBefore) ?? null,
  };
}

export async function listCards(): Promise<ListedCard[]> {
  const store = await readStore();
  return store.cards.map((card) => ({ ...publicCard(card), portraitData: null, hasPortrait: Boolean(card.portraitData), scans: scanSummary(store, card.id) }));
}
export async function getAdminCard(token: string) {
  const store = await readStore();
  const card = store.cards.find((item) => item.token === token);
  return card ? publicCard(card) : null;
}
export async function createCard(input: Omit<DoctorCard, 'id' | 'token' | 'createdAt' | 'status' | 'serial' | 'distributionStatus' | 'profileStatus' | 'printStatus' | 'hasClaimPin' | 'hasDoctorAccess'> & { profileStatus?: ProfileStatus }, actor: Actor) {
  return mutate((store) => {
    const prefix = input.edition === 'LIMITED' ? 'AZM-L' : input.edition === 'DEMO' ? 'AZM-D' : 'AZM-S';
    const consentProfile = Boolean(input.consentProfile);
    const profileStatus: ProfileStatus = input.profileStatus === 'PUBLISHED' && consentProfile ? 'PUBLISHED' : 'DRAFT';
    const card: StoredCard = { ...input, profileStatus, printStatus: 'NOT_PRINTED', id: randomUUID(), serial: nextSerial(store, prefix), token: randomBytes(24).toString('base64url'), status: 'ACTIVE', distributionStatus: 'NOT_DISTRIBUTED', createdAt: new Date().toISOString(), claimPin: null, claimFailures: 0, claimLockedUntil: null, ...noDoctorAccess() };
    store.cards.unshift(card);
    consentEvents(store, card, { consentProfile: false, consentPhoto: false }, 'admin-create', actor);
    auditEntry(store, 'CARD_CREATED', actor, card, `إنشاء كارت ${card.serial} (${input.edition}) — ${profileStatus === 'PUBLISHED' ? 'منشور' : 'مسودة'}`);
    return publicCard(card);
  });
}
export async function createBlankCards(count: number, actor: Actor) {
  return mutate((store) => {
    // Allocate serials against the progressively growing set so a bulk run never duplicates a serial.
    let nextValue = Number(nextSerial(store, 'AZM-S').slice('AZM-S'.length));
    const cards = Array.from({ length: count }, (): { card: StoredCard; pin: string } => {
      const pin = generateClaimPin();
      const serial = `AZM-S${String(nextValue).padStart(3, '0')}`;
      nextValue += 1;
      const card: StoredCard = {
        id: randomUUID(), token: randomBytes(24).toString('base64url'), serial,
        doctorNameAr: '', doctorNameEn: '', specialty: '', phone: '', whatsapp: '', email: '', clinicAddress: '', mapsUrl: '', website: '', bio: '', portraitData: null, extras: emptyExtras(),
        edition: 'STANDARD', status: 'UNCLAIMED', profileStatus: 'DRAFT', printStatus: 'NOT_PRINTED', distributionStatus: 'NOT_DISTRIBUTED', consentProfile: false, consentPhoto: false, createdAt: new Date().toISOString(),
        claimPin: encryptClaimPin(pin), claimFailures: 0, claimLockedUntil: null, ...noDoctorAccess(),
      };
      return { card, pin };
    });
    store.cards.unshift(...cards.map(({ card }) => card));
    for (const { card } of cards) auditEntry(store, 'BLANK_CARDS_CREATED', actor, card, `توليد كارت فارغ ${card.serial}`);
    return cards.map(({ card, pin }) => ({ ...publicCard(card), claimPin: pin }));
  });
}
export async function regenerateClaimPin(token: string, actor: Actor) {
  return mutate((store) => {
    const card = store.cards.find((item) => item.token === token);
    if (!card || card.status !== 'UNCLAIMED') return null;
    const pin = generateClaimPin();
    card.claimPin = encryptClaimPin(pin);
    card.claimFailures = 0;
    card.claimLockedUntil = null;
    auditEntry(store, 'CLAIM_PIN_RESET', actor, card, `إعادة توليد كود التفعيل للكارت ${card.serial}`);
    return { pin, serial: card.serial };
  });
}
export async function getUnclaimedCard(token: string) {
  // Read-only: scan accounting lives in recordScan(), called once by the public API route.
  const store = await readStore();
  const card = store.cards.find((item) => item.token === token && item.status === 'UNCLAIMED');
  return card ? { serial: card.serial, pinRequired: Boolean(card.claimPin) } : null;
}
/** Records exactly one scan (monthly aggregate + raw event with 60-day retention). */
export async function recordScan(token: string) {
  return mutate((store) => {
    const card = store.cards.find((item) => item.token === token);
    if (!card) return false;
    const now = new Date(); const month = now.toISOString().slice(0, 7); const key = `${card.id}:${month}`;
    store.monthly[key] = (store.monthly[key] ?? 0) + 1;
    store.scans.push({ cardId: card.id, at: now.toISOString() }); pruneEvents(store, now.getTime());
    return true;
  });
}
type ClaimInput = Pick<DoctorCard, 'doctorNameAr' | 'doctorNameEn' | 'specialty' | 'phone' | 'whatsapp' | 'email' | 'clinicAddress' | 'mapsUrl' | 'website' | 'bio' | 'portraitData' | 'extras' | 'consentPhoto'>;
export type ClaimResult = { ok: true; card: DoctorCard; editCode: string; editVersion: number } | { ok: false; reason: 'not-found' | 'pin' | 'locked' | 'missing-pin'; lockedUntil?: string };
export async function claimUnclaimedCard(token: string, profile: ClaimInput, pin: unknown): Promise<ClaimResult> {
  return mutate((store) => {
    const card = store.cards.find((item) => item.token === token && item.status === 'UNCLAIMED');
    if (!card) return { ok: false, reason: 'not-found' };
    if (card.claimLockedUntil && new Date(card.claimLockedUntil).getTime() > Date.now()) return { ok: false, reason: 'locked', lockedUntil: card.claimLockedUntil };
    if (!card.claimPin) { auditEntry(store, 'CLAIM_FAILED', null, card, `محاولة تفعيل لكارت ${card.serial} بدون كود تفعيل مُعد`); return { ok: false, reason: 'missing-pin' }; }
    if (!verifyClaimPin(pin, card.claimPin)) {
      card.claimFailures += 1;
      if (card.claimFailures >= 8) { card.claimLockedUntil = new Date(Date.now() + 15 * 60 * 1000).toISOString(); card.claimFailures = 0; }
      auditEntry(store, 'CLAIM_FAILED', null, card, `كود تفعيل خاطئ للكارت ${card.serial}`);
      return { ok: false, reason: 'pin' };
    }
    const before = { consentProfile: card.consentProfile, consentPhoto: card.consentPhoto };
    // Activating doctors get their self-edit code at once, so they can keep the profile up to date later.
    const editCode = generateEditCode();
    Object.assign(card, profile, { consentProfile: true, status: 'ACTIVE' as CardStatus, profileStatus: 'PUBLISHED' as ProfileStatus, claimFailures: 0, claimLockedUntil: null, editCodeHash: hashEditCode(editCode), editFailures: 0, editLockedUntil: null, editVersion: card.editVersion + 1 });
    consentEvents(store, card, before, 'doctor-claim', null);
    auditEntry(store, 'CARD_CLAIMED', null, card, `الطبيب فعّل الكارت ${card.serial} ونشر البروفايل`);
    return { ok: true, card: publicCard(card), editCode, editVersion: card.editVersion };
  });
}
type DetailsPatch = Partial<Pick<DoctorCard, 'doctorNameAr' | 'doctorNameEn' | 'specialty' | 'phone' | 'whatsapp' | 'email' | 'clinicAddress' | 'mapsUrl' | 'website' | 'bio' | 'portraitData' | 'extras' | 'edition' | 'consentProfile' | 'consentPhoto'>>;
export async function updateCardDetails(token: string, patch: DetailsPatch, actor: Actor, source: ConsentSource = 'admin-edit'): Promise<{ ok: true; card: DoctorCard } | { ok: false; reason: 'not-found' | 'revoked' }> {
  return mutate((store) => {
    const card = store.cards.find((item) => item.token === token);
    if (!card) return { ok: false, reason: 'not-found' };
    if (card.status === 'REVOKED') return { ok: false, reason: 'revoked' };
    const before = { consentProfile: card.consentProfile, consentPhoto: card.consentPhoto };
    Object.assign(card, patch);
    if (!card.consentProfile && card.profileStatus === 'PUBLISHED') {
      // Never keep a profile public after consent was withdrawn.
      card.profileStatus = 'UNPUBLISHED';
      auditEntry(store, 'PROFILE_UNPUBLISHED', actor, card, 'سحب موافقة البروفايل — أُلغي النشر تلقائيًا');
    }
    consentEvents(store, card, before, source, actor);
    auditEntry(store, source === 'doctor-edit' ? 'DOCTOR_UPDATED' : 'CARD_UPDATED', actor, card, source === 'doctor-edit' ? `الطبيب عدّل بياناته في الكارت ${card.serial}` : `تعديل بيانات الطبيب في الكارت ${card.serial}`);
    return { ok: true, card: publicCard(card) };
  });
}
export type DoctorLoginResult = { ok: true; cardId: string; version: number } | { ok: false; reason: 'unavailable' | 'locked' | 'code'; lockedUntil?: string };
/** Issues a new self-edit code (shown once). Older codes and sessions stop working. Not for unclaimed or revoked cards. */
export async function grantDoctorAccess(token: string, actor: Actor): Promise<{ code: string; serial: string } | null> {
  return mutate((store) => {
    const card = store.cards.find((item) => item.token === token);
    if (!card || card.status === 'UNCLAIMED' || card.status === 'REVOKED') return null;
    const code = generateEditCode();
    Object.assign(card, { editCodeHash: hashEditCode(code), editFailures: 0, editLockedUntil: null, editVersion: card.editVersion + 1 });
    auditEntry(store, 'DOCTOR_ACCESS_GRANTED', actor, card, `إصدار كود تعديل للطبيب على الكارت ${card.serial}`);
    return { code, serial: card.serial };
  });
}
export async function revokeDoctorAccess(token: string, actor: Actor): Promise<boolean> {
  return mutate((store) => {
    const card = store.cards.find((item) => item.token === token);
    if (!card || !card.editCodeHash) return false;
    Object.assign(card, { editCodeHash: null, editFailures: 0, editLockedUntil: null, editVersion: card.editVersion + 1 });
    auditEntry(store, 'DOCTOR_ACCESS_REVOKED', actor, card, `سحب صلاحية تعديل الطبيب على الكارت ${card.serial}`);
    return true;
  });
}
/** Checks a doctor's edit code. Wrong codes count towards a per-card lockout, like activation PINs. */
export async function doctorLogin(token: string, code: unknown): Promise<DoctorLoginResult> {
  return mutate((store): DoctorLoginResult => {
    const card = store.cards.find((item) => item.token === token);
    if (!card || card.status !== 'ACTIVE' || !card.editCodeHash) return { ok: false, reason: 'unavailable' };
    if (card.editLockedUntil && new Date(card.editLockedUntil).getTime() > Date.now()) return { ok: false, reason: 'locked', lockedUntil: card.editLockedUntil };
    if (!verifyEditCode(code, card.editCodeHash)) {
      card.editFailures += 1;
      if (card.editFailures >= EDIT_MAX_FAILURES) { card.editLockedUntil = new Date(Date.now() + EDIT_LOCK_MINUTES * 60 * 1000).toISOString(); card.editFailures = 0; }
      auditEntry(store, 'DOCTOR_LOGIN_FAILED', null, card, `كود تعديل خاطئ للكارت ${card.serial}`);
      return { ok: false, reason: 'code' };
    }
    card.editFailures = 0; card.editLockedUntil = null;
    auditEntry(store, 'DOCTOR_LOGIN', null, card, `الطبيب دخل لتعديل بيانات الكارت ${card.serial}`);
    return { ok: true, cardId: card.id, version: card.editVersion };
  });
}
/** The card a doctor session may edit — null once access was revoked/reissued, or the card is not active. */
export async function getDoctorCard(token: string, cardId: string, version: number): Promise<DoctorCard | null> {
  const card = (await readStore()).cards.find((item) => item.token === token);
  return card && card.id === cardId && card.status === 'ACTIVE' && card.editCodeHash && card.editVersion === version ? publicCard(card) : null;
}
export async function setCardStatus(token: string, status: 'SUSPENDED' | 'ACTIVE', actor: Actor) {
  return mutate((store) => {
    const card = store.cards.find((item) => item.token === token);
    if (!card || card.status === 'REVOKED' || card.status === 'UNCLAIMED') return null;
    card.status = status;
    auditEntry(store, status === 'SUSPENDED' ? 'CARD_SUSPENDED' : 'CARD_REACTIVATED', actor, card, status === 'SUSPENDED' ? `إيقاف الكارت ${card.serial}` : `إعادة تفعيل الكارت ${card.serial}`);
    return publicCard(card);
  });
}
export async function revokeCard(token: string, actor: Actor) {
  return mutate((store) => {
    const card = store.cards.find((item) => item.token === token);
    if (!card || card.status === 'REVOKED') return null;
    card.status = 'REVOKED';
    card.profileStatus = 'UNPUBLISHED';
    auditEntry(store, 'CARD_REVOKED', actor, card, `إلغاء الكارت ${card.serial} نهائيًا وإخفاء البروفايل`);
    return publicCard(card);
  });
}
/**
 * Permanently deletes a card with its scan history and consent records. Irreversible. The activity log keeps one
 * CARD_DELETED entry (serial only, no personal data); earlier entries stay but lose their link to the card.
 */
export async function deleteCard(token: string, actor: Actor): Promise<{ serial: string } | null> {
  return mutate((store) => {
    const card = store.cards.find((item) => item.token === token);
    if (!card) return null;
    store.cards = store.cards.filter((item) => item.id !== card.id);
    store.scans = store.scans.filter((event) => event.cardId !== card.id);
    for (const key of Object.keys(store.monthly)) if (key.startsWith(`${card.id}:`)) delete store.monthly[key];
    store.consents = store.consents.filter((event) => event.cardId !== card.id);
    store.bookings = store.bookings.filter((booking) => booking.cardId !== card.id);
    for (const entry of store.audit) if (entry.cardId === card.id) entry.cardId = null;
    const entry = auditEntry(store, 'CARD_DELETED', actor, null, `حذف الكارت ${card.serial} نهائيًا مع سجلات المسح والموافقات`);
    entry.cardSerial = card.serial;
    return { serial: card.serial };
  });
}
/** A patient's booking request for a published card; null when the card is not publicly visible. */
export async function createBooking(token: string, input: BookingInput): Promise<Booking | null> {
  return mutate((store) => {
    const card = store.cards.find((item) => item.token === token);
    if (!card || card.status !== 'ACTIVE' || !card.consentProfile || card.profileStatus !== 'PUBLISHED') return null;
    let code = bookingCode();
    while (store.bookings.some((item) => item.code === code)) code = bookingCode();
    const booking: Booking = { id: randomUUID(), code, cardId: card.id, ...input, createdAt: new Date().toISOString() };
    store.bookings.push(booking);
    auditEntry(store, 'BOOKING_REQUESTED', null, card, `طلب حجز ${code} ليوم ${input.date} الساعة ${input.time}`);
    return booking;
  });
}
/** Most recent booking requests of a card (admin). */
export async function listBookings(token: string, limit = 20): Promise<Booking[]> {
  const store = await readStore();
  const card = store.cards.find((item) => item.token === token);
  if (!card) return [];
  return store.bookings.filter((item) => item.cardId === card.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, Math.min(Math.max(limit, 1), 100));
}
export async function setProfileStatus(token: string, profileStatus: ProfileStatus, actor: Actor) {
  return mutate((store) => {
    const card = store.cards.find((item) => item.token === token);
    if (!card || card.status === 'REVOKED') return null;
    if (profileStatus === 'PUBLISHED' && !card.consentProfile) return { ok: false as const, reason: 'consent-required' as const };
    card.profileStatus = profileStatus;
    auditEntry(store, profileStatus === 'PUBLISHED' ? 'PROFILE_PUBLISHED' : profileStatus === 'UNPUBLISHED' ? 'PROFILE_UNPUBLISHED' : 'PROFILE_DRAFTED', actor, card, `تغيير حالة نشر بروفايل الكارت ${card.serial} إلى ${profileStatus}`);
    return { ok: true as const, card: publicCard(card) };
  });
}
export async function setPrintStatus(token: string, printStatus: PrintStatus, actor: Actor) {
  return mutate((store) => {
    const card = store.cards.find((item) => item.token === token);
    if (!card) return null;
    card.printStatus = printStatus;
    auditEntry(store, 'PRINT_STATUS', actor, card, `حالة الطباعة للكارت ${card.serial}: ${printStatus}`);
    return publicCard(card);
  });
}
export async function setDistributionStatus(token: string, distributionStatus: 'DISTRIBUTED' | 'NOT_DISTRIBUTED', actor: Actor) {
  return mutate((store) => {
    const card = store.cards.find((item) => item.token === token);
    if (!card) return null;
    card.distributionStatus = distributionStatus;
    card.distributedAt = distributionStatus === 'DISTRIBUTED' ? new Date().toISOString() : undefined;
    auditEntry(store, distributionStatus === 'DISTRIBUTED' ? 'CARD_DISTRIBUTED' : 'CARD_UNDISTRIBUTED', actor, card, distributionStatus === 'DISTRIBUTED' ? `تسجيل تسليم الكارت ${card.serial}` : `إلغاء تسجيل تسليم الكارت ${card.serial}`);
    return publicCard(card);
  });
}
/** Legacy shim kept for the print/public metadata paths that predate lifecycle separation. */
export async function updateCard(token: string, patch: Partial<Pick<DoctorCard, 'edition' | 'distributionStatus' | 'consentProfile' | 'consentPhoto'>>, actor: Actor = null) {
  return mutate((store) => {
    const card = store.cards.find((item) => item.token === token); if (!card) return null;
    const before = { consentProfile: card.consentProfile, consentPhoto: card.consentPhoto };
    Object.assign(card, patch);
    if (patch.distributionStatus) card.distributedAt = patch.distributionStatus === 'DISTRIBUTED' ? new Date().toISOString() : undefined;
    consentEvents(store, card, before, 'admin-edit', actor);
    return publicCard(card);
  });
}
export async function getCardForPrint(token: string) {
  // Production print only: a card is printable when it is an UNCLAIMED blank headed for
  // activation (QR must land on the claim page) or an ACTIVE card whose profile is
  // PUBLISHED (QR lands on a live page). Suspended/unpublished/draft profiles are
  // refused — their QR would lead to a dead page.
  const store = await readStore(); const card = store.cards.find((item) => item.token === token);
  if (!card) return null;
  if (card.status === 'REVOKED') return null;
  const printable = card.status === 'UNCLAIMED' || (card.status === 'ACTIVE' && card.profileStatus === 'PUBLISHED');
  if (!printable) return null;
  const { doctorNameAr, doctorNameEn, specialty, serial, token: qrToken, edition, portraitData, status } = card;
  return { doctorNameAr, doctorNameEn, specialty, serial, token: qrToken, edition, status, profileStatus: card.profileStatus, portraitData: card.consentPhoto ? portraitData : null, claimPin: card.status === 'UNCLAIMED' ? decryptClaimPin(card.claimPin) : null };
}
export async function getPublicCardSnapshot(token: string) {
  const store = await readStore();
  const card = store.cards.find((item) => item.token === token);
  return card && card.status === 'ACTIVE' && card.consentProfile && card.profileStatus === 'PUBLISHED' ? publicCard(card) : null;
}

// ---------- admins ----------
export async function countAdmins() {
  const store = await readStore();
  return store.admins.length;
}
export async function listAdmins(): Promise<AdminSummary[]> {
  const store = await readStore();
  return store.admins.map(adminSummary);
}
export async function findAdminByUsername(username: string): Promise<StoredAdmin | null> {
  const store = await readStore();
  const normalized = username.trim().toLowerCase();
  return store.admins.find((admin) => admin.username === normalized) ?? null;
}
export async function createAdmin(input: { username: string; displayName: string; role: 'OWNER' | 'OPERATOR'; password: string }, actor: Actor): Promise<AdminSummary | null> {
  return mutate((store) => {
    const username = input.username.trim().toLowerCase();
    if (!/^[a-z0-9._-]{3,40}$/.test(username) || store.admins.some((admin) => admin.username === username)) return null;
    const admin: StoredAdmin = { id: randomUUID(), username, displayName: input.displayName.trim().slice(0, 80) || username, role: input.role, passwordHash: hashPassword(input.password), createdAt: new Date().toISOString(), disabledAt: null };
    store.admins.push(admin);
    auditEntry(store, 'ADMIN_CREATED', actor, null, `إضافة المستخدم الإداري ${username} بدور ${admin.role}`);
    return adminSummary(admin);
  });
}
export type DisableResult = { ok: true; admin: AdminSummary } | { ok: false; reason: 'not-found' | 'last-owner' };
export async function setAdminDisabled(id: string, disabled: boolean, actor: Actor): Promise<DisableResult> {
  return mutate((store) => {
    const admin = store.admins.find((item) => item.id === id);
    if (!admin) return { ok: false, reason: 'not-found' };
    if (disabled && admin.role === 'OWNER' && store.admins.filter((item) => item.role === 'OWNER' && !item.disabledAt).length <= 1) {
      return { ok: false, reason: 'last-owner' };
    }
    admin.disabledAt = disabled ? new Date().toISOString() : null;
    auditEntry(store, disabled ? 'ADMIN_DISABLED' : 'ADMIN_ENABLED', actor, null, `${disabled ? 'إيقاف' : 'إعادة تفعيل'} المستخدم ${admin.username}`);
    return { ok: true, admin: adminSummary(admin) };
  });
}
export async function verifyAdminCredentials(username: string, password: string): Promise<AdminSummary | null> {
  const store = await readStore();
  const admin = store.admins.find((item) => item.username === username.trim().toLowerCase());
  if (!admin || admin.disabledAt) return null;
  return verifyPassword(password, admin.passwordHash) ? adminSummary(admin) : null;
}
export async function recordAdminLogin(admin: AdminSummary | null, username: string, success: boolean) {
  return mutate((store) => {
    auditEntry(store, success ? 'ADMIN_LOGIN' : 'ADMIN_LOGIN_FAILED', admin ? { id: admin.id, name: admin.displayName, role: admin.role } : null, null, success ? `تسجيل دخول ${admin!.username}` : `فشل دخول للحساب ${username.slice(0, 40)}`);
  });
}

// ---------- audit & consents ----------
export async function listAudit(limit = 100): Promise<(AuditEntry & { cardSerial: string | null })[]> {
  const store = await readStore();
  return store.audit.slice().sort((a, b) => b.at.localeCompare(a.at)).slice(0, Math.min(Math.max(limit, 1), 250));
}
/** Most recent audit entry with one of the given action codes (e.g. the last RETENTION_RUN), or null. */
export async function lastAudit(actions: string[]): Promise<(AuditEntry & { cardSerial: string | null }) | null> {
  const store = await readStore();
  return store.audit.filter((entry) => actions.includes(entry.action)).sort((a, b) => b.at.localeCompare(a.at))[0] ?? null;
}
export async function listConsents(cardId: string): Promise<ConsentEvent[]> {
  const store = await readStore();
  return store.consents.filter((event) => event.cardId === cardId).sort((a, b) => a.at.localeCompare(b.at));
}
export async function recordAudit(action: string, actor: Actor, details: string, cardToken?: string) {
  return mutate((store) => {
    const card = cardToken ? store.cards.find((item) => item.token === cardToken) ?? null : null;
    auditEntry(store, action, actor, card, details);
  });
}

/** Records a print job and marks the listed cards as PRINTED. */
export async function recordPrintJob(input: { cardTokens: string[]; sheet: string; bleed: boolean; cropMarks: boolean; note: string }, actor: Actor) {
  return mutate((store) => {
    const job: PrintJob = { id: randomUUID(), at: new Date().toISOString(), actorId: actor?.id ?? null, actorName: actor?.name ?? 'النظام', sheet: input.sheet, bleed: input.bleed, cropMarks: input.cropMarks, note: input.note.slice(0, 200), cardTokens: input.cardTokens, status: 'PRINT_INITIATED' };
    store.printJobs.push(job);
    const marked: string[] = [];
    for (const token of input.cardTokens) {
      const card = store.cards.find((item) => item.token === token);
      if (!card) continue;
      card.printStatus = 'READY_FOR_PRINT';
      marked.push(card.serial);
    }
    auditEntry(store, 'PRINT_JOB', actor, null, `تسجيل بدء طباعة (${job.sheet}) لعدد ${marked.length} كارت: ${marked.join(', ')} — بانتظار تأكيد اكتمال الطباعة`);
    return job;
  });
}
/** Admin confirmation that a print run physically completed — flips cards to PRINTED and the latest matching PRINT_INITIATED jobs to PRINTED. */
export async function confirmPrintJob(cardTokens: string[], actor: Actor) {
  return mutate((store) => {
    const now = new Date().toISOString();
    const wanted = new Set(cardTokens);
    const marked: string[] = [];
    const skipped: string[] = [];
    for (const card of store.cards) {
      if (!wanted.has(card.token)) continue;
      if (card.printStatus !== 'READY_FOR_PRINT') { skipped.push(card.serial); continue; }
      card.printStatus = 'PRINTED';
      marked.push(card.serial);
    }
    const jobs = store.printJobs.filter((job) => job.status === 'PRINT_INITIATED' && job.cardTokens.length > 0 && job.cardTokens.every((token) => wanted.has(token)));
    for (const job of jobs) job.status = 'PRINTED';
    auditEntry(store, 'PRINT_CONFIRMED', actor, null, `تأكيد اكتمال الطباعة لـ ${marked.length} كارت (${marked.join(', ')})${skipped.length ? ` — تجاهل ${skipped.length} كارت ليست جاهزة للطباعة` : ''} — وظائف الطباعة المغلقة: ${jobs.length} — ${now}`);
    return { marked: marked.length, jobsClosed: jobs.length, skipped: skipped.length };
  });
}
/** True when the admin account exists and is not disabled. Used to invalidate sessions of disabled admins on every request. */
export async function isAdminActive(id: string) {
  const store = await readStore();
  const admin = store.admins.find((item) => item.id === id);
  return Boolean(admin && !admin.disabledAt);
}
/** CSV bulk import: every row becomes a DRAFT card with no consent attestation. */
export async function importCards(rows: { doctorNameAr: string; doctorNameEn: string; specialty: string; phone: string; whatsapp: string; email: string; clinicAddress: string; website: string; mapsUrl: string; bio: string }[], actor: Actor) {
  return mutate((store) => {
    const created: DoctorCard[] = [];
    let nextValue = Number(nextSerial(store, 'AZM-S').slice('AZM-S'.length));
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      const serial = `AZM-S${String(nextValue).padStart(3, '0')}`;
      nextValue += 1;
      const card: StoredCard = {
        id: randomUUID(), token: randomBytes(24).toString('base64url'), serial,
        ...row, portraitData: null, extras: emptyExtras(), edition: 'STANDARD', status: 'ACTIVE', profileStatus: 'DRAFT', printStatus: 'NOT_PRINTED', distributionStatus: 'NOT_DISTRIBUTED',
        consentProfile: false, consentPhoto: false, createdAt: new Date().toISOString(), claimPin: null, claimFailures: 0, claimLockedUntil: null, ...noDoctorAccess(),
      };
      created.push(publicCard(card));
      store.cards.unshift(card);
      auditEntry(store, 'CARDS_IMPORTED', actor, card, `استيراد ${card.serial} كمسودة بدون نشر`);
    }
    return created;
  });
}

export async function getAnalytics(): Promise<AnalyticsSummary> {
  const store = await readStore();
  const month = currentMonth();
  const monthlyTotals = new Map<string, number>();
  for (const [key, count] of Object.entries(store.monthly)) {
    const monthPart = key.slice(key.indexOf(':') + 1);
    monthlyTotals.set(monthPart, (monthlyTotals.get(monthPart) ?? 0) + count);
  }
  const monthly = [...monthlyTotals.entries()].sort(([a], [b]) => a.localeCompare(b)).slice(-12).map(([m, count]) => ({ month: m, count }));
  const perCard = new Map<string, number>();
  for (const [key, count] of Object.entries(store.monthly)) {
    const id = key.slice(0, key.indexOf(':'));
    perCard.set(id, (perCard.get(id) ?? 0) + count);
  }
  const topCards = [...perCard.entries()].map(([id, scans]) => {
    const card = store.cards.find((item) => item.id === id);
    return card ? { serial: card.serial, name: card.doctorNameAr || card.serial, scans } : null;
  }).filter((item): item is { serial: string; name: string; scans: number } => Boolean(item)).sort((a, b) => b.scans - a.scans).slice(0, 5);
  return {
    totalCards: store.cards.length,
    unclaimedCards: store.cards.filter((card) => card.status === 'UNCLAIMED').length,
    activeCards: store.cards.filter((card) => card.status === 'ACTIVE').length,
    suspendedCards: store.cards.filter((card) => card.status === 'SUSPENDED').length,
    revokedCards: store.cards.filter((card) => card.status === 'REVOKED').length,
    publishedCards: store.cards.filter((card) => card.profileStatus === 'PUBLISHED' && card.status === 'ACTIVE').length,
    distributedCards: store.cards.filter((card) => card.distributionStatus === 'DISTRIBUTED').length,
    totalScans: totalScans(store),
    scansThisMonth: monthlyTotals.get(month) ?? 0,
    monthly,
    topCards,
  };
}
