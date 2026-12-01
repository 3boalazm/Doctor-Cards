// Runs the Postgres store against an in-memory PGlite (real Postgres engine, no server needed).
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { createPgStore } from '../src/lib/store-pg.ts';
const db = new PGlite();
const store = createPgStore(async (t, p) => p?.length ? db.query(t, p) : { rows: ((await db.exec(t)).at(-1)?.rows ?? []) });
const base = { doctorNameEn: '', specialty: 'x', phone: '', whatsapp: '', email: '', clinicAddress: '', mapsUrl: '', website: '', bio: '', portraitData: null, consentPhoto: false };
const portrait = 'data:image/jpeg;base64,/9j/2Q==';

// --- create + publish + public visibility ---
const a = await store.createCard({ ...base, doctorNameAr: 'أ', edition: 'STANDARD', consentProfile: true, consentPhoto: true, portraitData: portrait, profileStatus: 'PUBLISHED' }, null);
const b = await store.createCard({ ...base, doctorNameAr: 'ب', edition: 'LIMITED', consentProfile: true, profileStatus: 'PUBLISHED' }, null);
assert.equal(a.serial, 'AZM-S001'); assert.equal(b.serial, 'AZM-L002');
assert.equal(a.profileStatus, 'PUBLISHED');
assert.match(a.token, /^[A-Za-z0-9_-]{32}$/);
assert.equal((await store.getPublicCardSnapshot(a.token)).doctorNameAr, 'أ');
assert.equal((await store.getCardForPrint(a.token)).portraitData, portrait, 'consented portrait is available to the admin print service');
await store.recordScan(a.token);
assert.equal((await store.listCards()).find((c) => c.id === a.id).scans, 1);
await store.recordScan(a.token);
assert.equal((await store.listCards()).find((c) => c.id === a.id).scans, 2);
assert.ok((await store.listCards()).find((c) => c.id === a.id).hasPortrait, 'list strips portrait bytes but keeps the flag');
assert.equal((await store.listCards()).find((c) => c.id === a.id).portraitData, null, 'list must not return portrait bytes');

// --- lifecycle: suspend, then withdraw consent => auto-unpublish ---
assert.equal((await store.setCardStatus(a.token, 'SUSPENDED', null)).status, 'SUSPENDED');
assert.equal(await store.getPublicCardSnapshot(a.token), null);
assert.equal(await store.getCardForPrint(a.token), null, 'suspended cards must not reach production print');
await store.setCardStatus(a.token, 'ACTIVE', null);
const beforeUnpublish = await store.updateCardDetails(a.token, { consentProfile: false }, null);
assert.equal(beforeUnpublish.ok, true);
if (beforeUnpublish.ok) assert.equal(beforeUnpublish.card.profileStatus, 'UNPUBLISHED', 'withdrawing profile consent must auto-unpublish');
assert.equal(await store.getPublicCardSnapshot(a.token), null);
const republish = await store.setProfileStatus(a.token, 'PUBLISHED', null);
assert.equal(republish.ok, false, 'publish must require consent');
await store.updateCardDetails(a.token, { consentProfile: true }, null);
assert.equal((await store.setProfileStatus(a.token, 'PUBLISHED', null)).ok, true);

// --- revoke is terminal ---
const revoked = await store.revokeCard(a.token, null);
assert.equal(revoked.status, 'REVOKED');
assert.equal(revoked.profileStatus, 'UNPUBLISHED');
assert.equal(await store.setCardStatus(a.token, 'ACTIVE', null), null, 'revoked card cannot be reactivated');
assert.equal(await store.getCardForPrint(a.token), null);
const revokedUpdate = await store.updateCardDetails(a.token, { specialty: 'nope' }, null);
assert.equal(revokedUpdate.ok, false);

// --- consent evidence ledger ---
const bPlain = await store.getAdminCard(b.token);
const consents = await store.listConsents(bPlain.id);
assert.ok(consents.length >= 1 && consents.every((event) => event.textVersion && event.cardSerial === b.serial), 'consent grants must be recorded with text version and serial');
assert.ok(consents.some((event) => event.action === 'GRANT' && event.kind === 'PROFILE'));

// --- distribution audit ---
const d = await store.setDistributionStatus(b.token, 'DISTRIBUTED', null);
assert.ok(d.distributedAt);
assert.equal((await store.setDistributionStatus(b.token, 'NOT_DISTRIBUTED', null)).distributedAt, undefined);

// --- blanks: PIN-gated claim, one-time ---
const blanks = await store.createBlankCards(3, null);
assert.equal(blanks.length, 3); assert.ok(blanks.every((card) => card.status === 'UNCLAIMED' && !card.doctorNameAr && /^\d{6}$/.test(card.claimPin)));
const unclaimed = await store.getUnclaimedCard(blanks[0].token); assert.equal(unclaimed.serial, blanks[0].serial);
// read paths must NEVER count a scan
const before = (await store.getAnalytics()).totalScans;
await store.getUnclaimedCard(blanks[0].token);
await store.getPublicCardSnapshot(a.token);
assert.equal((await store.getAnalytics()).totalScans, before, 'reads must not increment scans');
assert.equal((await store.getCardForPrint(blanks[0].token)).claimPin, blanks[0].claimPin, 'admin print proof renders the activation PIN for unclaimed cards');
const claim = { doctorNameAr: 'تفعيل', doctorNameEn: '', specialty: '', phone: '', whatsapp: '', email: '', clinicAddress: '', mapsUrl: '', website: '', bio: '', portraitData: null, consentPhoto: false, extras: undefined };
const wrong = blanks[0].claimPin === '000000' ? '111111' : '000000';
const wrongPin = await store.claimUnclaimedCard(blanks[0].token, claim, wrong);
assert.equal(wrongPin.ok, false);
const claimed = await store.claimUnclaimedCard(blanks[0].token, claim, blanks[0].claimPin);
assert.equal(claimed.ok, true);
assert.equal((await store.getUnclaimedCard(blanks[0].token)), null);
const reclaim = await store.claimUnclaimedCard(blanks[0].token, claim, blanks[0].claimPin);
assert.equal(reclaim.ok, false, 'claim must be one-time');
// concurrent wrong-PIN attempts are counted atomically: after >=8 attempts the card locks
const burst = blanks[2].claimPin === '000000' ? '111111' : '000000';
const burstResults = await Promise.all(Array.from({ length: 10 }, () => store.claimUnclaimedCard(blanks[2].token, claim, burst)));
assert.ok(burstResults.some((r) => !r.ok));
const lockedAttempt = await store.claimUnclaimedCard(blanks[2].token, claim, blanks[2].claimPin);
assert.equal(lockedAttempt.ok, false, 'locked card must refuse even the correct PIN');
assert.equal(lockedAttempt.reason, 'locked');

const claimAudit = await store.listAudit(20);
assert.ok(claimAudit.some((entry) => entry.action === 'CARD_CLAIMED'), 'claim must be audited');
const claimConsents = await store.listConsents(blanks[0].id);
assert.ok(claimConsents.some((event) => event.source === 'doctor-claim' && event.action === 'GRANT'), 'doctor consent must be recorded with source=doctor-claim');

// --- print jobs are recorded and mark cards PRINTED ---
const job = await store.recordPrintJob({ cardTokens: [blanks[1].token], sheet: 'A4', bleed: true, cropMarks: true, note: 'test run' }, null);
assert.equal(job.sheet, 'A4');
assert.equal(job.status, 'PRINT_INITIATED');
assert.equal((await store.getAdminCard(blanks[1].token)).printStatus, 'READY_FOR_PRINT');
const confirm = await store.confirmPrintJob([blanks[1].token], null);
assert.equal(confirm.marked, 1);
assert.equal(confirm.jobsClosed, 1);
assert.equal((await store.getAdminCard(blanks[1].token)).printStatus, 'PRINTED');

// --- extended profile sections round-trip through jsonb ---
const extras = { workplaces: ['مستشفى'], bookingUrl: 'https://book.example/', bookingPhone: '0100', hours: [{ day: 1, open: true, from: '17:00', to: '22:00' }], hoursNote: '', credentials: ['MD'], services: ['إيكو'], fees: { consultation: '500', followUp: '' }, insurance: [] };
assert.deepEqual((await store.createCard({ ...base, doctorNameAr: 'ج', edition: 'STANDARD', consentProfile: true, extras }, null)).extras.services, ['إيكو']);
assert.deepEqual((await store.updateCardDetails(b.token, { extras: { ...extras, credentials: ['PhD'] } }, null)).ok, true);
assert.deepEqual((await store.listCards()).find((c) => c.id === a.id).extras.workplaces, [], 'cards created without extras read back empty');

// --- CSV import creates DRAFT cards without consent ---
const imported = await store.importCards([{ doctorNameAr: 'مستورد ١', doctorNameEn: 'Imported One', specialty: 'جلدية', phone: '', whatsapp: '', email: '', clinicAddress: '', website: '', mapsUrl: '', bio: '' }], null);
assert.equal(imported.length, 1);
assert.equal(imported[0].profileStatus, 'DRAFT');
assert.equal(imported[0].consentProfile, false);

// --- admins: bootstrap + individual accounts + roles + disable guard ---
assert.equal(await store.countAdmins(), 0);
await store.createAdmin({ username: 'admin', displayName: 'المالك', role: 'OWNER', password: 'password-123456' }, null);
assert.equal(await store.countAdmins(), 1);
assert.ok(await store.verifyAdminCredentials('admin', 'password-123456'));
assert.equal(await store.verifyAdminCredentials('admin', 'wrong-password'), null);
await store.createAdmin({ username: 'ops1', displayName: 'العمليات', role: 'OPERATOR', password: 'password-abcdef' }, null);
const admins = await store.listAdmins();
assert.equal(admins.length, 2);
const ops = admins.find((item) => item.username === 'ops1');
assert.equal(ops.role, 'OPERATOR');
const disableOps = await store.setAdminDisabled(ops.id, true, null);
assert.equal(disableOps.ok, true);
assert.equal(await store.verifyAdminCredentials('ops1', 'password-abcdef'), null, 'disabled admin cannot sign in');
assert.equal(await store.isAdminActive(ops.id), false, 'disabled admin must be reported inactive (session invalidation)');
const owner = admins.find((item) => item.username === 'admin');
assert.equal(await store.isAdminActive(owner.id), true);
const lastOwner = await store.setAdminDisabled(owner.id, true, null);
assert.equal(lastOwner.ok, false, 'the last active owner must not be disabled');

// --- analytics + audit + retention ---
const analytics = await store.getAnalytics();
assert.ok(analytics.totalCards >= 7);
assert.ok(analytics.totalScans >= 2);
assert.ok(Array.isArray(analytics.monthly) && Array.isArray(analytics.topCards));
const audit = await store.listAudit(50);
assert.ok(audit.some((entry) => entry.action === 'BLANK_CARDS_CREATED'));
assert.ok(audit.some((entry) => entry.action === 'PRINT_JOB'));
assert.ok(audit.some((entry) => entry.action === 'PRINT_CONFIRMED'));
assert.ok(audit.some((entry) => entry.action === 'CARDS_IMPORTED'));
assert.ok(!('passwordHash' in (await store.listAdmins())[0]), 'admin summaries must not leak password hashes');
await store.cleanupExpiredScans();

// Simulate an existing pre-upgrade schema: CREATE TABLE IF NOT EXISTS leaves it intact,
// then the idempotent ALTER TABLE migrations must add the new lifecycle/PIN columns.
const legacyDb = new PGlite();
const legacyStore = createPgStore(async (text, params) => {
  const compatibleSql = text.replace('portrait_data text, created_at', 'created_at'); // old install predates portrait_data; the idempotent ALTER in SCHEMA must re-add it
  return params?.length ? legacyDb.query(compatibleSql, params) : { rows: ((await legacyDb.exec(compatibleSql)).at(-1)?.rows ?? []) };
});
const migrated = await legacyStore.createCard({ ...base, doctorNameAr: 'قديم', edition: 'STANDARD', consentProfile: true, consentPhoto: true, portraitData: portrait, profileStatus: 'PUBLISHED' }, null);
assert.equal((await legacyStore.getCardForPrint(migrated.token)).portraitData, portrait, 'legacy schema must migrate safely with portrait column');
assert.equal((await legacyStore.getAdminCard(migrated.token)).profileStatus, 'PUBLISHED', 'legacy base insert defaults are sane');

// --- permanent delete: card, scans, monthly totals and consent evidence go; audit keeps a serial-only entry ---
const doomed = await store.createCard({ ...base, doctorNameAr: 'محذوف', edition: 'STANDARD', consentProfile: true, profileStatus: 'PUBLISHED' }, null);
await store.recordScan(doomed.token);
const doomedId = doomed.id;
assert.ok((await db.query('SELECT count(*)::int AS n FROM dc_consent_events WHERE card_id = $1', [doomedId])).rows[0].n > 0, 'fixture has consent evidence');
const deleted = await store.deleteCard(doomed.token, { id: 'owner-1', name: 'مالك', role: 'OWNER' });
assert.deepEqual(deleted, { serial: doomed.serial });
assert.equal(await store.getAdminCard(doomed.token), null, 'card is gone');
for (const table of ['dc_scans', 'dc_monthly', 'dc_consent_events']) {
  assert.equal((await db.query(`SELECT count(*)::int AS n FROM ${table} WHERE card_id = $1`, [doomedId])).rows[0].n, 0, `${table} rows are deleted with the card`);
}
const deletionAudit = (await db.query(`SELECT card_id, details, actor_name FROM dc_audit WHERE action = 'CARD_DELETED'`)).rows;
assert.equal(deletionAudit.length, 1); assert.equal(deletionAudit[0].card_id, null); assert.ok(deletionAudit[0].details.includes(doomed.serial)); assert.equal(deletionAudit[0].actor_name, 'مالك');
assert.ok(!deletionAudit[0].details.includes('محذوف'), 'the audit entry keeps no personal data');
assert.equal(await store.deleteCard(doomed.token, null), null, 'deleting twice finds nothing');

// --- patient booking requests ---
const clinic = await store.createCard({ ...base, doctorNameAr: 'عيادة الحجز', edition: 'STANDARD', consentProfile: true, profileStatus: 'PUBLISHED' }, null);
const request = { patientName: 'مريض اختبار', patientPhone: '01012345678', date: '2026-12-01', time: '18:30', note: '' };
const first = await store.createBooking(clinic.token, request);
assert.match(first.code, /^BK-/); assert.equal(first.cardId, clinic.id);
await store.createBooking(clinic.token, { ...request, time: '19:00', patientName: 'مريض ٢' });
const listed = await store.listBookings(clinic.token);
assert.deepEqual(listed.map((b) => b.patientName), ['مريض ٢', 'مريض اختبار'], 'newest first');
assert.equal(listed[1].date, '2026-12-01'); assert.equal(listed[1].time, '18:30');
const bookingAudit = (await db.query(`SELECT details FROM dc_audit WHERE action = 'BOOKING_REQUESTED'`)).rows;
assert.equal(bookingAudit.length, 2); assert.ok(!bookingAudit.some((r) => r.details.includes('مريض') || r.details.includes('0101')), 'audit keeps no patient data');
const draftCard = await store.createCard({ ...base, doctorNameAr: 'مسودة', edition: 'STANDARD', consentProfile: false }, null);
assert.equal(await store.createBooking(draftCard.token, request), null, 'no bookings for unpublished cards');
// Retention: requests 60+ days after their appointment are deleted; recent and future ones stay.
await db.query(`INSERT INTO dc_bookings (id, card_id, code, patient_name, patient_phone, booking_date, booking_time) VALUES
  (gen_random_uuid(), $1, 'BK-OLD01', 'قديم', '01000000001', (now() AT TIME ZONE 'Africa/Cairo')::date - 61, '10:00'),
  (gen_random_uuid(), $1, 'BK-OLD02', 'قديم ٢', '01000000002', (now() AT TIME ZONE 'Africa/Cairo')::date - 400, '10:00'),
  (gen_random_uuid(), $1, 'BK-EDGE1', 'حد', '01000000003', (now() AT TIME ZONE 'Africa/Cairo')::date - 60, '10:00')`, [clinic.id]);
assert.equal(await store.countExpiredBookings(), 2, 'counting is non-destructive');
assert.equal(await store.countExpiredBookings(), 2);
assert.equal(await store.cleanupExpiredBookings(), 2);
assert.deepEqual((await store.listBookings(clinic.token)).map((b) => b.code).filter((c) => c.startsWith('BK-OLD')), [], 'expired requests are gone');
assert.ok((await store.listBookings(clinic.token)).some((b) => b.code === 'BK-EDGE1'), 'exactly 60 days ago is kept');
assert.equal((await store.listBookings(clinic.token)).filter((b) => !b.code.startsWith('BK-EDGE')).length, 2, 'upcoming requests are kept');
assert.equal(await store.cleanupExpiredBookings(), 0);
await store.deleteCard(clinic.token, null);
assert.equal((await db.query('SELECT count(*)::int AS n FROM dc_bookings WHERE card_id = $1', [clinic.id])).rows[0].n, 0, 'bookings are deleted with their card');

// --- doctor self-edit access ---
const doc = blanks[0].token;
assert.match(claimed.editCode, /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/, 'activation hands the doctor an edit code');
assert.equal((await store.getAdminCard(doc)).hasDoctorAccess, true);
assert.equal((await store.listCards()).find((c) => c.token === doc).hasDoctorAccess, true, 'the list shows who has edit access');
assert.equal((await store.listCards()).find((c) => c.token === blanks[1].token).hasDoctorAccess, false);
assert.ok(!('editCodeHash' in (await store.getAdminCard(doc))), 'the code hash never leaves the store');
const login1 = await store.doctorLogin(doc, claimed.editCode.toLowerCase().replace('-', ' '));
assert.equal(login1.ok, true, 'codes are case- and separator-insensitive');
assert.ok(await store.getDoctorCard(doc, login1.cardId, login1.version));
assert.equal(await store.getDoctorCard(blanks[1].token, login1.cardId, login1.version), null, 'a session opens only its own card');
const doctor = { id: `doctor:${login1.cardId}`, name: 'الطبيب (تعديل ذاتي)', role: 'DOCTOR' };
const edited = await store.updateCardDetails(doc, { specialty: 'جلدية' }, doctor, 'doctor-edit');
assert.equal(edited.ok && edited.card.specialty, 'جلدية');
assert.equal((await store.getPublicCardSnapshot(doc)).specialty, 'جلدية', 'the edit is live on the public profile at once');
assert.ok((await store.listAudit(20)).some((e) => e.action === 'DOCTOR_UPDATED' && e.actorName === doctor.name), 'audited as the doctor');
// Reissuing a code ends older sessions and the old code.
const reissued = await store.grantDoctorAccess(doc, null);
assert.notEqual(reissued.code, claimed.editCode);
assert.equal(await store.getDoctorCard(doc, login1.cardId, login1.version), null, 'reissuing ends older sessions');
assert.equal((await store.doctorLogin(doc, claimed.editCode)).ok, false, 'the old code stops working');
// Eight wrong codes lock the card for 15 minutes, even for the right code.
const wrongCode = reissued.code === 'AAAA-AAAA' ? 'BBBB-BBBB' : 'AAAA-AAAA';
// (the old-code attempt above was failure 1)
for (let i = 0; i < 7; i++) assert.equal((await store.doctorLogin(doc, wrongCode)).reason, 'code', `failure ${i + 2}`);
assert.equal((await store.doctorLogin(doc, reissued.code)).reason, 'locked');
await db.query('UPDATE dc_cards SET edit_locked_until = NULL WHERE token = $1', [doc]);
const login2 = await store.doctorLogin(doc, reissued.code);
assert.equal(login2.ok, true);
// Revoking ends access; unclaimed and suspended cards cannot be edited by a doctor.
assert.equal(await store.revokeDoctorAccess(doc, null), true);
assert.equal(await store.getDoctorCard(doc, login2.cardId, login2.version), null, 'revoking ends the session');
assert.equal((await store.doctorLogin(doc, reissued.code)).reason, 'unavailable');
assert.equal(await store.revokeDoctorAccess(doc, null), false);
assert.equal(await store.grantDoctorAccess(blanks[1].token, null), null, 'unclaimed cards cannot get an edit code');
const again = await store.grantDoctorAccess(doc, null);
await store.setCardStatus(doc, 'SUSPENDED', null);
assert.equal((await store.doctorLogin(doc, again.code)).reason, 'unavailable', 'suspended cards cannot be edited');
await store.setCardStatus(doc, 'ACTIVE', null);
assert.equal((await store.doctorLogin(doc, again.code)).ok, true);

console.log('PG store tests passed: lifecycle, consent evidence, PIN claim, print jobs, import, admins, analytics, audit, retention, legacy migration, permanent delete, bookings + retention, doctor self-edit');
