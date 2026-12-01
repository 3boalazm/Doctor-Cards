import type { APIRequestContext, Page } from '@playwright/test';
import { test, expect, login, createCard, findCard, sql } from './support/fixtures';
import { E2E } from './support/env';

// Phase 6B — scheduled scan retention end to end, on PostgreSQL (migration 2 · dc_retention_runs).
// Two servers share the store: E2E.baseURL has no CRON_SECRET (like Production today), E2E.cronBaseURL has a
// synthetic one. Faults are injected with temporary triggers that every test removes in `finally`.
test.skip(!E2E.databaseUrl, 'retention E2E needs E2E_DATABASE_URL (PostgreSQL); CI provides it');

const cron = (path: string) => `${E2E.cronBaseURL}${path}`;
const bearer = { authorization: `Bearer ${E2E.cronSecret}` };
const warning = (page: Page) => page.locator('.prototype-note.warn');

async function seedCardWithScans(request: APIRequestContext) {
  const created = await createCard(request, { doctorNameAr: 'د. احتفاظ اختبار', consentProfile: true, publish: true });
  const { id } = await findCard(request, (c) => c.token === created.token);
  await sql(`INSERT INTO dc_scans (card_id, at) VALUES ($1, now() - interval '61 days'), ($1, now() - interval '90 days'), ($1, now() - interval '2 days')`, [id]);
  return id;
}
const scans = async (cardId: string) => {
  const [row] = await sql<{ expired: number; recent: number }>(`SELECT count(*) FILTER (WHERE at < now() - interval '60 days')::int AS expired, count(*) FILTER (WHERE at >= now() - interval '60 days')::int AS recent FROM dc_scans WHERE card_id = $1`, [cardId]);
  return row;
};
const runs = () => sql<{ status: string; dry_run: boolean; trigger: string; affected: number | null; error: string | null }>(`SELECT status, dry_run, trigger, affected, error FROM dc_retention_runs ORDER BY started_at`);
async function status(request: APIRequestContext, base = E2E.cronBaseURL) {
  const response = await request.get(`${base}/api/status`);
  expect(response.ok()).toBeTruthy();
  return (await response.json()).retention as Record<string, unknown>;
}

test.describe('P0 · Phase 6B — scan retention', () => {
  test('dry run counts without deleting; the real run deletes only expired scans, records SUCCEEDED and clears the dashboard warning', async ({ page }) => {
    await login(page);
    const cardId = await seedCardWithScans(page.request);

    await page.goto(E2E.cronBaseURL);
    await expect(warning(page)).toContainText('حذف سجلات المسح متأخر'); // no successful run yet → stale
    expect((await status(page.request)).stale).toBe(true);

    const dry = await page.request.get(cron('/api/cron/scan-retention?dryRun=1'), { headers: bearer });
    expect(dry.status()).toBe(200);
    const dryBody = await dry.json();
    expect(dryBody).toMatchObject({ ok: true, dryRun: true, wouldDelete: 2, via: 'cron', auditRecorded: true });
    expect(await scans(cardId), 'dry run deletes nothing').toEqual({ expired: 2, recent: 1 });
    expect((await status(page.request)).stale, 'a dry run is not a successful retention run').toBe(true);

    const real = await page.request.post(cron('/api/cron/scan-retention'), { headers: bearer });
    expect(real.status()).toBe(200);
    expect(await real.json()).toMatchObject({ ok: true, dryRun: false, deleted: 2, via: 'cron' });
    expect(await scans(cardId), 'only expired scans are deleted').toEqual({ expired: 0, recent: 1 });
    expect(await runs()).toEqual([
      expect.objectContaining({ status: 'SUCCEEDED', dry_run: true, trigger: 'cron', affected: 2 }),
      expect.objectContaining({ status: 'SUCCEEDED', dry_run: false, trigger: 'cron', affected: 2 }),
    ]);
    const after = await status(page.request);
    expect(after).toMatchObject({ stale: false, lastRunDeleted: 2, lastFailureAt: null });
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: /مرحبًا/ })).toBeVisible();
    await expect(warning(page), 'healthy retention shows no warning').toHaveCount(0);
  });

  test('without CRON_SECRET every bearer is refused and the dashboard says the schedule cannot run', async ({ page, request }) => {
    await login(page);
    // `request` carries no admin session: these are exactly the calls the scheduler would make.
    for (const headers of [{} as Record<string, string>, bearer, { authorization: 'Bearer ' }, { authorization: 'Bearer undefined' }]) {
      expect((await request.fetch(`${E2E.baseURL}/api/cron/scan-retention`, { method: 'POST', headers })).status(), `no secret configured → 401 for ${JSON.stringify(headers)}`).toBe(401);
    }
    for (const headers of [{} as Record<string, string>, { authorization: 'Bearer wrong' }, { authorization: `Bearer ${E2E.cronSecret}x` }, { authorization: E2E.cronSecret }]) {
      expect((await request.get(cron('/api/cron/scan-retention?dryRun=1'), { headers })).status(), `where a secret exists, ${JSON.stringify(headers)} is refused`).toBe(401);
    }
    expect(await runs(), 'refused calls record nothing').toEqual([]);
    await page.goto('/');
    await expect(warning(page)).toContainText('حذف سجلات المسح المجدول لا يعمل');
    await expect(warning(page)).toContainText('CRON_SECRET');
  });

  test('a run whose start cannot be recorded deletes nothing', async ({ page }) => {
    await login(page);
    const cardId = await seedCardWithScans(page.request);
    await sql(`CREATE OR REPLACE FUNCTION e2e_fault() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'e2e injected fault'; END $$`);
    await sql(`CREATE TRIGGER e2e_fault_start BEFORE INSERT ON dc_retention_runs FOR EACH ROW EXECUTE FUNCTION e2e_fault()`);
    try {
      const response = await page.request.post(cron('/api/cron/scan-retention'), { headers: bearer });
      expect(response.status()).toBe(500);
      expect((await response.json()).deleted).toBeUndefined();
      expect(await scans(cardId), 'no deletion without a recorded STARTED run').toEqual({ expired: 2, recent: 1 });
    } finally {
      await sql(`DROP TRIGGER IF EXISTS e2e_fault_start ON dc_retention_runs`);
      await sql(`DROP FUNCTION IF EXISTS e2e_fault()`);
    }
    expect(await runs()).toEqual([]);
  });

  test('when the result cannot be recorded after a successful deletion, the API says so and the run surfaces as stuck', async ({ page }) => {
    await login(page);
    const cardId = await seedCardWithScans(page.request);
    // Only the STARTED → SUCCEEDED update is refused; STARTED insert and the deletion itself work.
    await sql(`CREATE OR REPLACE FUNCTION e2e_fault_success() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.status = 'SUCCEEDED' THEN RAISE EXCEPTION 'e2e injected fault'; END IF; RETURN NEW; END $$`);
    await sql(`CREATE TRIGGER e2e_fault_finish BEFORE UPDATE ON dc_retention_runs FOR EACH ROW EXECUTE FUNCTION e2e_fault_success()`);
    try {
      const response = await page.request.post(cron('/api/cron/scan-retention'), { headers: bearer });
      expect(response.status(), 'never a silent success').toBe(500);
      expect(await response.json()).toMatchObject({ ok: false, resultRecorded: false, deleted: 2 });
    } finally {
      await sql(`DROP TRIGGER IF EXISTS e2e_fault_finish ON dc_retention_runs`);
      await sql(`DROP FUNCTION IF EXISTS e2e_fault_success()`);
    }
    expect(await scans(cardId), 'the deletion itself happened').toEqual({ expired: 0, recent: 1 });
    expect(await runs()).toEqual([expect.objectContaining({ status: 'STARTED', dry_run: false, affected: null })]);
    await sql(`UPDATE dc_retention_runs SET started_at = now() - interval '20 minutes' WHERE status = 'STARTED'`);
    expect(await status(page.request)).toMatchObject({ lastFailureKind: 'stuck', stale: true });
    await page.goto(E2E.cronBaseURL);
    await expect(warning(page)).toContainText('تشغيل بدأ ولم يُسجَّل انتهاؤه');
  });

  test('a failed deletion is recorded as FAILED, reported on the dashboard, and cleared by the next good run', async ({ page }) => {
    await login(page);
    const cardId = await seedCardWithScans(page.request);
    await sql(`CREATE OR REPLACE FUNCTION e2e_fault() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'e2e injected fault'; END $$`);
    await sql(`CREATE TRIGGER e2e_fault_delete BEFORE DELETE ON dc_scans FOR EACH ROW EXECUTE FUNCTION e2e_fault()`);
    try {
      const response = await page.request.post(cron('/api/cron/scan-retention'), { headers: bearer });
      expect(response.status()).toBe(500);
      expect(await response.json()).toMatchObject({ ok: false, failureRecorded: true, auditRecorded: true });
    } finally {
      await sql(`DROP TRIGGER IF EXISTS e2e_fault_delete ON dc_scans`);
      await sql(`DROP FUNCTION IF EXISTS e2e_fault()`);
    }
    expect(await scans(cardId), 'the failed run deleted nothing').toEqual({ expired: 2, recent: 1 });
    const [failed] = await runs();
    expect(failed).toMatchObject({ status: 'FAILED', dry_run: false, trigger: 'cron', affected: null });
    expect(failed.error).toContain('e2e injected fault');
    expect(await status(page.request)).toMatchObject({ lastFailureKind: 'failed', stale: true });
    await page.goto(E2E.cronBaseURL);
    await expect(warning(page)).toContainText('فشل آخر تشغيل لحذف سجلات المسح');
    await expect(warning(page)).toContainText('آخر محاولة فاشلة');

    expect((await page.request.post(cron('/api/cron/scan-retention'), { headers: bearer })).status()).toBe(200);
    expect(await scans(cardId)).toEqual({ expired: 0, recent: 1 });
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: /مرحبًا/ })).toBeVisible();
    await expect(warning(page), 'a newer successful run clears the failure warning').toHaveCount(0);
  });

  test('a run left STARTED is reported as stuck', async ({ page }) => {
    await login(page);
    // An earlier successful run (so retention is not stale), then a newer run that started 20 min ago and never finished.
    await sql(`INSERT INTO dc_retention_runs (id, trigger, dry_run, status, started_at, finished_at, duration_ms, affected)
               VALUES (gen_random_uuid(), 'cron', false, 'SUCCEEDED', now() - interval '2 hours', now() - interval '2 hours', 40, 0),
                      (gen_random_uuid(), 'cron', false, 'STARTED', now() - interval '20 minutes', NULL, NULL, NULL)`);
    expect(await status(page.request)).toMatchObject({ stale: false });
    expect(await status(page.request)).toMatchObject({ lastFailureKind: 'stuck' });
    await page.goto(E2E.cronBaseURL);
    await expect(warning(page)).toContainText('تشغيل بدأ ولم يُسجَّل انتهاؤه');
  });

  test('status reports "unavailable" when the run records cannot be read', async ({ page }) => {
    await login(page);
    await sql(`ALTER TABLE dc_retention_runs RENAME TO dc_retention_runs_e2e_hidden`);
    try {
      expect(await status(page.request)).toEqual({ unavailable: true, stale: true });
      await page.goto(E2E.cronBaseURL);
      await expect(warning(page)).toContainText('تعذر قراءة حالة حذف سجلات المسح');
    } finally {
      await sql(`ALTER TABLE IF EXISTS dc_retention_runs_e2e_hidden RENAME TO dc_retention_runs`);
    }
    expect((await status(page.request)).unavailable).toBeUndefined();
  });

  test('the daily job also deletes booking requests 60 days after their appointment', async ({ page }) => {
    await login(page);
    const cardId = await seedCardWithScans(page.request);
    await sql(`INSERT INTO dc_bookings (id, card_id, code, patient_name, patient_phone, booking_date, booking_time) VALUES
      (gen_random_uuid(), $1, 'BK-OLDXX', 'مريض قديم', '01000000001', (now() AT TIME ZONE 'Africa/Cairo')::date - 90, '10:00'),
      (gen_random_uuid(), $1, 'BK-NEWXX', 'مريض جديد', '01000000002', (now() AT TIME ZONE 'Africa/Cairo')::date + 1, '10:00')`, [cardId]);
    const dry = await (await page.request.get(cron('/api/cron/scan-retention?dryRun=1'), { headers: bearer })).json();
    expect(dry.wouldDelete, '2 expired scans + 1 expired booking').toBe(3);
    const real = await (await page.request.post(cron('/api/cron/scan-retention'), { headers: bearer })).json();
    expect(real.deleted).toBe(3);
    expect((await sql<{ code: string }>(`SELECT code FROM dc_bookings WHERE card_id = $1`, [cardId])).map((r) => r.code)).toEqual(['BK-NEWXX']);
  });

  test('an admin can dry-run from a session; the run is recorded with trigger "admin"', async ({ page }) => {
    await login(page);
    await seedCardWithScans(page.request);
    const response = await page.request.get('/api/cron/scan-retention?dryRun=1');
    expect(response.status()).toBe(200);
    expect(await response.json()).toMatchObject({ dryRun: true, wouldDelete: 2, via: 'admin' });
    expect(await runs()).toEqual([expect.objectContaining({ status: 'SUCCEEDED', dry_run: true, trigger: 'admin', affected: 2 })]);
  });
});
