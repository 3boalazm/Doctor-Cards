import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';

const base = process.env.TEST_BASE_URL || 'http://localhost:3000';
const createdTokens = [];
const testAdminUsernames = [];
const adminPassword = process.env.ADMIN_PASSWORD || 'doctorcards-preview-only';
try {
  const login = await fetch(`${base}/api/auth`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: 'admin', password: adminPassword }) });
  assert.equal(login.status, 200, 'local admin login should bootstrap and succeed');
  const cookie = login.headers.get('set-cookie')?.split(';')[0];
  assert.ok(cookie, 'login should set an HttpOnly session cookie');
  const headers = { 'content-type': 'application/json', cookie };
  const denied = await fetch(`${base}/api/cards`);
  assert.equal(denied.status, 401, 'admin listing must reject unauthenticated requests');

  // --- Lifecycle: create without consent => DRAFT, not publicly visible ---
  const draft = await fetch(`${base}/api/cards`, { method: 'POST', headers, body: JSON.stringify({ doctorNameAr: 'مسودة بدون موافقة', specialty: 'باطنة', edition: 'DEMO' }) });
  assert.equal(draft.status, 201, 'card without consent may be saved as a draft');
  const draftCard = await draft.json(); createdTokens.push(draftCard.token);
  assert.equal(draftCard.profileStatus, 'DRAFT');
  const draftPublic = await fetch(`${base}/api/cards/${draftCard.token}`);
  assert.equal(draftPublic.status, 404, 'unconsented draft must not be publicly visible');
  const publishDenied = await fetch(`${base}/api/cards/${draftCard.token}`, { method: 'PATCH', headers, body: JSON.stringify({ action: 'set-profile-status', profileStatus: 'PUBLISHED' }) });
  assert.equal(publishDenied.status, 400, 'publish must require recorded consent');

  // --- Lifecycle: consent + publish => live profile ---
  const create = await fetch(`${base}/api/cards`, { method: 'POST', headers, body: JSON.stringify({ doctorNameAr: 'اختبار تكاملي', doctorNameEn: 'Integration Test', specialty: 'اختبار', phone: '+201000000000', email: 'test@example.test', portraitData: 'data:image/jpeg;base64,/9j/2Q==', edition: 'DEMO', consentProfile: true, consentPhoto: true }) });
  assert.equal(create.status, 201, 'authorized admin should create a demo card');
  const card = await create.json(); createdTokens.push(card.token);
  assert.equal(card.profileStatus, 'PUBLISHED');
  assert.match(card.serial, /^AZM-D\d{3}$/);
  assert.match(card.token, /^[A-Za-z0-9_-]{32}$/);
  const profileResponse = await fetch(`${base}/api/cards/${card.token}`);
  assert.equal(profileResponse.status, 200, 'active QR route should resolve a published profile');
  const profile = await profileResponse.json();
  assert.equal(profile.doctorNameAr, 'اختبار تكاملي');
  assert.equal(profile.portraitData, 'data:image/jpeg;base64,/9j/2Q==', 'consented portrait should render on public profile');
  assert.equal('serial' in profile, false, 'public profile must not expose internal serial');
  assert.equal('token' in profile, false, 'public profile must not expose token');
  const printDenied = await fetch(`${base}/api/cards/${card.token}?mode=print`);
  assert.equal(printDenied.status, 401, 'print proof is an admin tool and must require a session');
  const printResponse = await fetch(`${base}/api/cards/${card.token}?mode=print`, { headers: { cookie } });
  assert.equal((await printResponse.json()).portraitData, 'data:image/jpeg;base64,/9j/2Q==');
  const vcfResponse = await fetch(`${base}/api/cards/${card.token}/vcf`);
  assert.equal(vcfResponse.status, 200);
  assert.match(vcfResponse.headers.get('content-type'), /text\/vcard/);
  const vcf = await vcfResponse.text();
  assert.match(vcf, /VERSION:3\.0\r\n/);
  assert.match(vcf, /FN:اختبار تكاملي \/ Integration Test\r\n/);
  assert.match(vcf, /TEL;TYPE=WORK,VOICE:\+201000000000\r\n/);

  // --- Suspension hides the profile ---
  const suspend = await fetch(`${base}/api/cards/${card.token}`, { method: 'PATCH', headers, body: JSON.stringify({ action: 'toggle-status', status: 'SUSPENDED' }) });
  assert.equal(suspend.status, 200);
  const hidden = await fetch(`${base}/api/cards/${card.token}`);
  assert.equal(hidden.status, 404, 'suspended card must hide its profile');
  const reactivate = await fetch(`${base}/api/cards/${card.token}`, { method: 'PATCH', headers, body: JSON.stringify({ action: 'toggle-status', status: 'ACTIVE' }) });
  assert.equal(reactivate.status, 200);

  // --- Withdrawing profile consent auto-unpublishes ---
  const unpublish = await fetch(`${base}/api/cards/${card.token}`, { method: 'PATCH', headers, body: JSON.stringify({ doctorNameAr: 'اختبار تكاملي', specialty: 'اختبار', consentProfile: false, consentPhoto: false, edition: 'DEMO' }) });
  assert.equal(unpublish.status, 200);
  const hiddenAfterConsent = await fetch(`${base}/api/cards/${card.token}`);
  assert.equal(hiddenAfterConsent.status, 404, 'withdrawing consent must unpublish the profile automatically');
  const republishDenied = await fetch(`${base}/api/cards/${card.token}`, { method: 'PATCH', headers, body: JSON.stringify({ action: 'set-profile-status', profileStatus: 'PUBLISHED' }) });
  assert.equal(republishDenied.status, 400);
  const consents = await (await fetch(`${base}/api/cards/${card.token}?mode=consents`, { headers: { cookie } })).json();
  assert.ok(Array.isArray(consents) && consents.length >= 2, 'consent evidence events must be recorded');
  assert.ok(consents.some((event) => event.action === 'WITHDRAW'), 'withdrawal must be recorded in the consent log');

  // --- Distribution marking ---
  const distribution = await fetch(`${base}/api/cards/${card.token}`, { method: 'PATCH', headers, body: JSON.stringify({ action: 'toggle-distribution', distributionStatus: 'DISTRIBUTED' }) });
  assert.equal(distribution.status, 200);

  // --- Bulk blanks: claiming requires the activation PIN ---
  const bulk = await fetch(`${base}/api/cards/bulk`, { method: 'POST', headers, body: JSON.stringify({ count: 2 }) });
  assert.equal(bulk.status, 201, 'admin should bulk-generate blank cards');
  const blankCards = (await bulk.json()).cards; assert.equal(blankCards.length, 2);
  assert.ok(blankCards.every((item) => item.claimPin && /^\d{6}$/.test(item.claimPin)), 'each blank card gets a 6-digit activation PIN shown once');
  const blank = blankCards[0]; createdTokens.push(...blankCards.map((item) => item.token));
  assert.equal(blank.status, 'UNCLAIMED'); assert.equal(blank.doctorNameAr, '');
  const claimLanding = await fetch(`${base}/api/cards/${blank.token}`);
  const claimPayload = await claimLanding.json();
  assert.equal(claimPayload.state, 'UNCLAIMED'); assert.equal(claimPayload.serial, blank.serial);
  const claimData = { doctorNameAr: 'طبيب مستلم', doctorNameEn: 'Claimed Doctor', specialty: 'باطنة', phone: '+201111111111', consentProfile: true };
  const noPin = await fetch(`${base}/api/cards/${blank.token}/claim`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(claimData) });
  assert.equal(noPin.status, 401, 'claim without PIN must be rejected');
  const wrongPin = await fetch(`${base}/api/cards/${blank.token}/claim`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...claimData, claimPin: '000000' }) });
  assert.ok([401, 429].includes(wrongPin.status), 'claim with a wrong PIN must be rejected');
  const claimed = await fetch(`${base}/api/cards/${blank.token}/claim`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...claimData, claimPin: blank.claimPin }) });
  assert.equal(claimed.status, 200, 'doctor may claim a blank card with the activation PIN after explicit consent');
  const claimedProfile = await (await fetch(`${base}/api/cards/${blank.token}`)).json();
  assert.equal(claimedProfile.state, 'ACTIVE'); assert.equal(claimedProfile.doctorNameAr, 'طبيب مستلم');
  const duplicateClaim = await fetch(`${base}/api/cards/${blank.token}/claim`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...claimData, claimPin: blank.claimPin }) });
  assert.equal(duplicateClaim.status, 409, 'a card must not be claimed twice');

  // --- Print lifecycle: eligibility gate + two-step confirmation ---
  const printDraftDenied = await fetch(`${base}/api/cards/${draftCard.token}?mode=print`, { headers: { cookie } });
  assert.equal(printDraftDenied.status, 404, 'an unpublished draft must not reach production print');
  const printDraftResponse = await printDraftDenied.json();
  assert.match(printDraftResponse.error, /غير مؤهل/);
  const recordPrint = await fetch(`${base}/api/print-jobs`, { method: 'POST', headers, body: JSON.stringify({ cardTokens: [card.token], sheet: 'A4', bleed: true, cropMarks: true }) });
  assert.equal(recordPrint.status, 201);
  const printJobBody = await recordPrint.json();
  assert.equal(printJobBody.status, 'PRINT_INITIATED', 'a print run starts as PRINT_INITIATED, not PRINTED');
  const afterRecord = await fetch(`${base}/api/cards/${card.token}?mode=admin`, { headers: { cookie } });
  assert.equal((await afterRecord.json()).printStatus, 'READY_FOR_PRINT', 'recording a print run must not mark the card PRINTED');
  const confirmPrint = await fetch(`${base}/api/cards/${card.token}`, { method: 'PATCH', headers, body: JSON.stringify({ action: 'confirm-printed', cardTokens: [card.token] }) });
  assert.equal(confirmPrint.status, 200);
  const afterConfirm = await fetch(`${base}/api/cards/${card.token}?mode=admin`, { headers: { cookie } });
  assert.equal((await afterConfirm.json()).printStatus, 'PRINTED', 'only the explicit admin confirmation marks the card PRINTED');

  // --- Session invalidation: a disabled admin loses access immediately ---
  const operatorUsername = `harden${Date.now().toString(36)}`;
  testAdminUsernames.push(operatorUsername);
  const createOperator = await fetch(`${base}/api/admins`, { method: 'POST', headers, body: JSON.stringify({ username: operatorUsername, displayName: 'اختبار التشديد', password: 'hardening-pass-123', role: 'OPERATOR' }) });
  assert.equal(createOperator.status, 201);
  const operator = await createOperator.json();
  const operatorLogin = await fetch(`${base}/api/auth`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username: operatorUsername, password: 'hardening-pass-123' }) });
  assert.equal(operatorLogin.status, 200);
  const operatorCookie = operatorLogin.headers.get('set-cookie')?.split(';')[0];
  const operatorBefore = await fetch(`${base}/api/cards`, { headers: { cookie: operatorCookie } });
  assert.equal(operatorBefore.status, 200);
  // Permanent delete: OWNER only, and only with the serial typed back.
  const doomedResponse = await fetch(`${base}/api/cards`, { method: 'POST', headers, body: JSON.stringify({ doctorNameAr: 'كارت للحذف', specialty: 'اختبار', edition: 'DEMO' }) });
  const doomed = await doomedResponse.json(); createdTokens.push(doomed.token);
  assert.equal((await fetch(`${base}/api/cards/${doomed.token}`, { method: 'DELETE', headers: { 'content-type': 'application/json', cookie: operatorCookie }, body: JSON.stringify({ confirmSerial: doomed.serial }) })).status, 403, 'operators cannot delete permanently');
  assert.equal((await fetch(`${base}/api/cards/${doomed.token}`, { method: 'DELETE', headers, body: JSON.stringify({ confirmSerial: 'WRONG' }) })).status, 400, 'a wrong serial confirmation is refused');
  assert.equal((await fetch(`${base}/api/cards/${doomed.token}`, { method: 'DELETE' })).status, 401, 'anonymous delete is refused');
  const deleteResponse = await fetch(`${base}/api/cards/${doomed.token}`, { method: 'DELETE', headers, body: JSON.stringify({ confirmSerial: doomed.serial.toLowerCase() }) });
  assert.equal(deleteResponse.status, 200, 'the owner can delete with the serial confirmed');
  assert.deepEqual(await deleteResponse.json(), { deleted: true, serial: doomed.serial });
  createdTokens.splice(createdTokens.indexOf(doomed.token), 1); // gone — no longer counts as a stored test card
  assert.equal((await fetch(`${base}/api/cards/${doomed.token}?mode=admin`, { headers: { cookie } })).status, 404, 'the deleted card is gone');
  assert.ok(!(await (await fetch(`${base}/api/cards`, { headers: { cookie } })).json()).some((item) => item.token === doomed.token), 'and no longer listed');
  assert.equal((await fetch(`${base}/api/cards/${doomed.token}`, { method: 'DELETE', headers, body: JSON.stringify({ confirmSerial: doomed.serial }) })).status, 404);
  // Patient booking requests (public POST, admin GET).
  const everyDay = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, open: true, from: '00:00', to: '23:30' }));
  const clinicResponse = await fetch(`${base}/api/cards`, { method: 'POST', headers, body: JSON.stringify({ doctorNameAr: 'عيادة حجز اختبار', specialty: 'اختبار', edition: 'DEMO', consentProfile: true, publish: true, extras: { hours: everyDay } }) });
  assert.equal(clinicResponse.status, 201);
  const clinic = await clinicResponse.json(); createdTokens.push(clinic.token);
  const tomorrow = new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Cairo' }).format(new Date(Date.now() + 24 * 3600_000));
  const bookingBody = { patientName: 'مريض تجريبي', patientPhone: '01012345678', date: tomorrow, time: '12:00', note: '', consent: true };
  const bookingIp = { 'content-type': 'application/json', 'x-forwarded-for': `198.51.100.${Math.floor(Math.random() * 200)}` };
  assert.equal((await fetch(`${base}/api/cards/${clinic.token}/bookings`, { method: 'POST', headers: bookingIp, body: JSON.stringify({ ...bookingBody, consent: false }) })).status, 400, 'booking without consent is refused');
  assert.equal((await fetch(`${base}/api/cards/${clinic.token}/bookings`, { method: 'POST', headers: bookingIp, body: JSON.stringify({ ...bookingBody, time: '12:10' }) })).status, 400, 'a time outside the slots is refused');
  const booked = await fetch(`${base}/api/cards/${clinic.token}/bookings`, { method: 'POST', headers: bookingIp, body: JSON.stringify(bookingBody) });
  assert.equal(booked.status, 201, 'a valid booking request is accepted');
  const bookedBody = await booked.json();
  assert.match(bookedBody.code, /^BK-/); assert.equal(bookedBody.date, tomorrow);
  const unpublished = await (await fetch(`${base}/api/cards`, { method: 'POST', headers, body: JSON.stringify({ doctorNameAr: 'مسودة بدون حجز', specialty: 'اختبار', edition: 'DEMO', extras: { hours: everyDay } }) })).json(); createdTokens.push(unpublished.token);
  assert.equal((await fetch(`${base}/api/cards/${unpublished.token}/bookings`, { method: 'POST', headers: bookingIp, body: JSON.stringify(bookingBody) })).status, 404, 'no bookings on unpublished cards');
  assert.equal((await fetch(`${base}/api/cards/${clinic.token}/bookings`)).status, 401, 'booking list is admin-only');
  const bookingList = await (await fetch(`${base}/api/cards/${clinic.token}/bookings`, { headers: { cookie } })).json();
  assert.ok(bookingList.some((b) => b.code === bookedBody.code && b.patientPhone === '01012345678'), 'admin sees the request');
  for (let i = 0; i < 5; i += 1) await fetch(`${base}/api/cards/${clinic.token}/bookings`, { method: 'POST', headers: bookingIp, body: JSON.stringify({ ...bookingBody, consent: false }) });
  assert.equal((await fetch(`${base}/api/cards/${clinic.token}/bookings`, { method: 'POST', headers: bookingIp, body: JSON.stringify(bookingBody) })).status, 429, 'booking spam is throttled');
  const disableOperator = await fetch(`${base}/api/admins`, { method: 'PATCH', headers, body: JSON.stringify({ id: operator.id, disabled: true }) });
  assert.equal(disableOperator.status, 200);
  const operatorAfter = await fetch(`${base}/api/cards`, { headers: { cookie: operatorCookie } });
  assert.equal(operatorAfter.status, 401, 'a disabled admin session must stop working immediately');
  const enableOperator = await fetch(`${base}/api/admins`, { method: 'PATCH', headers, body: JSON.stringify({ id: operator.id, disabled: false }) });
  assert.equal(enableOperator.status, 200);

  // --- Revoke is terminal ---
  const revoke = await fetch(`${base}/api/cards/${card.token}`, { method: 'PATCH', headers, body: JSON.stringify({ action: 'revoke' }) });
  assert.equal(revoke.status, 200);
  const revokedProfile = await fetch(`${base}/api/cards/${card.token}`);
  assert.equal(revokedProfile.status, 404, 'revoked card must hide its profile');
  const revive = await fetch(`${base}/api/cards/${card.token}`, { method: 'PATCH', headers, body: JSON.stringify({ action: 'toggle-status', status: 'ACTIVE' }) });
  assert.equal(revive.status, 409, 'a revoked card must not be reactivated');

  // --- Audit, analytics, retention endpoints ---
  const audit = await fetch(`${base}/api/audit?limit=200`, { headers: { cookie } });
  assert.equal(audit.status, 200);
  const auditEntries = await audit.json();
  assert.ok(auditEntries.some((entry) => entry.action === 'CARD_CREATED'), 'audit log must record card creation');
  assert.ok(auditEntries.some((entry) => entry.action === 'CARD_CLAIMED' || entry.action === 'CLAIM_FAILED'), 'audit log must record claim events');
  const analytics = await fetch(`${base}/api/analytics`, { headers: { cookie } });
  assert.equal(analytics.status, 200);
  const analyticsBody = await analytics.json();
  assert.ok(analyticsBody.totalCards >= createdTokens.length, 'analytics must reflect stored cards');
  const cronDenied = await fetch(`${base}/api/cron/scan-retention`);
  assert.equal(cronDenied.status, 401, 'retention cron must reject calls without credentials');
  const wrongBearer = await fetch(`${base}/api/cron/scan-retention`, { headers: { authorization: 'Bearer not-the-secret' } });
  assert.equal(wrongBearer.status, 401, 'a wrong bearer token must be rejected');
  const cronSecret = process.env.TEST_CRON_SECRET;
  if (cronSecret) {
    // The scheduled run authenticates with the bearer only (no admin cookie) — exercise exactly that path.
    const bearer = { authorization: `Bearer ${cronSecret}` };
    assert.equal((await fetch(`${base}/api/cron/scan-retention`, { headers: { authorization: `Bearer ${cronSecret}x` } })).status, 401, 'a longer bearer must be rejected');
    assert.equal((await fetch(`${base}/api/cron/scan-retention`, { headers: { authorization: cronSecret } })).status, 401, 'the secret without the Bearer scheme must be rejected');
    // Seed one expired scan event for a synthetic card, then verify the dry run counts it without deleting it.
    const storeFile = new URL('../.data/store.json', import.meta.url);
    const seeded = JSON.parse(await readFile(storeFile, 'utf8'));
    const seedCard = seeded.cards.find((item) => item.token === createdTokens[0]);
    const expiredAt = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString();
    seeded.scans = [...(seeded.scans ?? []), { cardId: seedCard.id, at: expiredAt }];
    await writeFile(storeFile, JSON.stringify(seeded, null, 2));
    const expiredCount = async () => JSON.parse(await readFile(storeFile, 'utf8')).scans.filter((event) => event.at === expiredAt && event.cardId === seedCard.id).length;
    const bearerDry = await fetch(`${base}/api/cron/scan-retention?dryRun=1`, { headers: bearer });
    assert.equal(bearerDry.status, 200, 'a valid CRON_SECRET bearer may dry-run retention');
    const bearerDryBody = await bearerDry.json();
    assert.equal(bearerDryBody.via, 'cron'); assert.ok(bearerDryBody.wouldDelete >= 1, 'dry run counts the expired scan'); assert.ok(bearerDryBody.runId);
    assert.equal(await expiredCount(), 1, 'a dry run must not delete scan rows');
    const bearerRun = await fetch(`${base}/api/cron/scan-retention`, { method: 'POST', headers: bearer });
    assert.equal(bearerRun.status, 200, 'a valid CRON_SECRET bearer may run retention');
    const bearerRunBody = await bearerRun.json();
    assert.ok(bearerRunBody.deleted >= 1); assert.equal(bearerRunBody.auditRecorded, true);
    assert.equal(await expiredCount(), 0, 'the real run deletes the expired scan');
    const runs = JSON.parse(await readFile(storeFile, 'utf8')).retentionRuns ?? [];
    assert.ok(runs.some((run) => run.id === bearerRunBody.runId && run.status === 'SUCCEEDED' && run.trigger === 'cron'), 'the cron run is recorded durably');
  }
  const dryRun = await fetch(`${base}/api/cron/scan-retention?dryRun=1`, { headers: { cookie } });
  assert.equal(dryRun.status, 200, 'an authenticated admin may dry-run retention');
  const dryBody = await dryRun.json();
  assert.equal(dryBody.dryRun, true); assert.equal(typeof dryBody.wouldDelete, 'number'); assert.equal(dryBody.deleted, undefined, 'dry run must not delete');
  const cronAllowed = await fetch(`${base}/api/cron/scan-retention`, { headers: { cookie } });
  assert.equal(cronAllowed.status, 200, 'an authenticated admin may trigger retention');
  const runBody = await cronAllowed.json();
  assert.equal(runBody.dryRun, false); assert.equal(typeof runBody.deleted, 'number');
  const status = await (await fetch(`${base}/api/status`, { headers: { cookie } })).json();
  assert.equal(status.persistence, 'local-json', 'tests run on the JSON dev adapter (no VERCEL_ENV)');
  assert.ok(status.retention?.lastRunAt, 'status must report the retention run just performed');
  assert.equal(status.retention.stale, false, 'a run that just happened is not stale');
  const auditAfter = await (await fetch(`${base}/api/audit?limit=200`, { headers: { cookie } })).json();
  const auditList = Array.isArray(auditAfter) ? auditAfter : auditAfter.entries ?? auditAfter.audit ?? [];
  assert.ok(auditList.some((entry) => entry.action === 'RETENTION_DRY_RUN'), 'dry run must be audited');

  console.log('Smoke tests passed: bootstrap auth, lifecycle draft→publish, consent evidence + auto-unpublish, suspension, revoke-terminal, distribution, PIN-gated claim, audit, analytics, retention.');
} finally {
  // Remove only the synthetic test record; never mutate the demo or operational records.
  if (createdTokens.length) {
    try {
      const file = new URL('../.data/store.json', import.meta.url);
      const store = JSON.parse(await readFile(file, 'utf8'));
      store.admins = (store.admins ?? []).filter((item) => !testAdminUsernames.includes(item.username));
      const removed = store.cards.filter((item) => createdTokens.includes(item.token)).map((item) => item.id);
      store.cards = store.cards.filter((item) => !createdTokens.includes(item.token));
      store.scans = store.scans.filter((event) => !removed.includes(event.cardId));
      for (const key of Object.keys(store.monthly)) if (removed.some((id) => key.startsWith(`${id}:`))) delete store.monthly[key];
      store.audit = (store.audit ?? []).filter((entry) => !removed.includes(entry.cardId));
      store.consents = (store.consents ?? []).filter((event) => !removed.includes(event.cardId));
      await writeFile(file, JSON.stringify(store, null, 2));
    } catch { /* Test server may use a different storage path; synthetic test data is clearly named. */ }
  }
}
