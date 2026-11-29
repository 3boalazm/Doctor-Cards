import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { test as base, expect, type APIRequestContext, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import pg from 'pg';
import { E2E } from './env';

/** Wipes all application data so every test starts from a known, empty state (the OWNER is re-bootstrapped on login). */
export async function resetStore() {
  if (E2E.databaseUrl) {
    const client = new pg.Client({ connectionString: E2E.databaseUrl });
    await client.connect();
    try {
      await client.query(`DO $$ DECLARE r record; BEGIN
        FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = current_schema() AND tablename LIKE 'dc\\_%' LOOP
          EXECUTE format('TRUNCATE %I CASCADE', r.tablename);
        END LOOP; END $$;`);
    } finally { await client.end(); }
  } else {
    await rm(path.join(E2E.dataDir, 'store.json'), { force: true });
  }
}

export const test = base.extend<{ cleanStore: void }>({
  cleanStore: [async ({}, use) => { await resetStore(); await use(); }, { auto: true }],
});
export { expect };

/** Visible error/alert messages (excludes Next.js's empty route announcer, which also has role="alert"). */
export const alertMessage = (page: Page) => page.locator('[role="alert"]:not(#__next-route-announcer__)');

export const OPERATOR = { username: 'e2e-operator', displayName: 'مشغل اختبار', password: 'e2e-operator-password-synthetic' };

export async function login(page: Page, username = 'admin', password = E2E.ownerPassword) {
  await page.goto('/');
  await page.getByLabel('اسم المستخدم').fill(username);
  await page.getByLabel('كلمة المرور').fill(password);
  await page.getByRole('button', { name: 'دخول لوحة الإدارة' }).click();
  await expect(page.getByRole('heading', { level: 1, name: /مرحبًا/ })).toBeVisible();
}

type CardInput = { doctorNameAr: string; specialty?: string; consentProfile?: boolean; publish?: boolean; doctorNameEn?: string; phone?: string; whatsapp?: string; email?: string; clinicAddress?: string; bio?: string; extras?: Record<string, unknown> };
/** Creates a card through the admin API using the page's signed-in session. */
export async function createCard(request: APIRequestContext, input: CardInput) {
  const response = await request.post('/api/cards', { data: { specialty: 'باطنة', edition: 'STANDARD', consentProfile: false, ...input } });
  expect(response.status(), await response.text()).toBe(201);
  return response.json() as Promise<{ token: string; serial: string; profileStatus: string }>;
}
export async function findCard(request: APIRequestContext, predicate: (card: Record<string, string>) => boolean) {
  const response = await request.get('/api/cards');
  expect(response.ok()).toBeTruthy();
  const body = await response.json();
  const list: Record<string, string>[] = Array.isArray(body) ? body : body.cards ?? [];
  const card = list.find(predicate);
  expect(card, 'card should exist').toBeTruthy();
  return card!;
}
export async function auditActions(request: APIRequestContext) {
  const body = await (await request.get('/api/audit?limit=200')).json();
  const list: { action: string }[] = Array.isArray(body) ? body : body.entries ?? body.audit ?? [];
  return list.map((entry) => entry.action);
}

/** WCAG 2.1 A/AA automated checks. Violations fail the test and are attached as JSON evidence — never silently ignored. */
export async function expectNoA11yViolations(page: Page, context: string, options: { include?: string } = {}) {
  let builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);
  if (options.include) builder = builder.include(options.include);
  const results = await builder.analyze();
  await test.info().attach(`axe-${context}.json`, { body: JSON.stringify(results.violations, null, 2), contentType: 'application/json' });
  const summary = results.violations.map((v) => `${v.id} [${v.impact}] ${v.help} — ${v.nodes.slice(0, 4).map((n) => n.target.join(' ')).join(' | ')}`);
  expect(summary, `axe violations on ${context}`).toEqual([]);
}

export async function expectNoHorizontalOverflow(page: Page, context: string) {
  const size = await page.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(size.scroll, `${context}: page must not scroll horizontally (scrollWidth ${size.scroll} > clientWidth ${size.client})`).toBeLessThanOrEqual(size.client + 1);
}

export async function readDownload(download: import('@playwright/test').Download) {
  const file = await download.path();
  return readFile(file!, 'utf8');
}

/** A published card with the extended profile sections filled, for profile / a11y / layout checks. */
export const RICH_PROFILE = {
  doctorNameAr: 'د. سارة اختبار', doctorNameEn: 'Dr. Sara Test', specialty: 'أمراض القلب', phone: '+20 100 000 0000', whatsapp: '+20 100 000 0000',
  email: 'sara@example.com', clinicAddress: 'المعادي، القاهرة', bio: 'استشاري أمراض القلب — بيانات اختبار اصطناعية.', consentProfile: true, publish: true,
  extras: {
    workplaces: 'مستشفى اختبار\nمركز اختبار الطبي', bookingUrl: 'https://example.com/book', bookingPhone: '+20 100 000 0001',
    hoursNote: 'الكشف بالحجز المسبق', services: 'رسم قلب\nإيكو', credentials: 'دكتوراه أمراض القلب — جامعة اختبار',
    fees: { consultation: '500 ج.م', followUp: '250 ج.م' }, insurance: 'تأمين اختبار',
  },
};
