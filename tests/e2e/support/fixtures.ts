import { readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { test as base, expect, type APIRequestContext, type Browser, type BrowserContext, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import pg from 'pg';
import { E2E } from './env';

/** Tables that describe the schema, not test data — never wiped (dc_schema_migrations arrives with versioned migrations). */
const KEEP_TABLES = ['dc_schema_migrations'];

/** Wipes all application data so every test starts from a known, empty state (the OWNER is re-bootstrapped on login). */
export async function resetStore() {
  if (E2E.databaseUrl) {
    const client = new pg.Client({ connectionString: E2E.databaseUrl });
    await client.connect();
    try {
      const { rows } = await client.query(`SELECT current_database() AS db`);
      if (rows[0].db !== new URL(E2E.databaseUrl).pathname.slice(1)) throw new Error(`Connected to unexpected database ${rows[0].db}`);
      await client.query(`DO $$ DECLARE r record; BEGIN
        FOR r IN SELECT tablename FROM pg_tables WHERE schemaname = current_schema() AND tablename LIKE 'dc\\_%' AND tablename <> ALL ($keep$${'{' + KEEP_TABLES.join(',') + '}'}$keep$::text[]) LOOP
          EXECUTE format('TRUNCATE %I CASCADE', r.tablename);
        END LOOP; END $$;`);
    } finally { await client.end(); }
  } else {
    await rm(path.join(E2E.dataDir, 'store.json'), { force: true });
  }
}

/** Direct SQL against the dedicated E2E database (guarded in env.ts). For seeding and fault injection in PostgreSQL-only specs. */
export async function sql<T extends Record<string, unknown> = Record<string, unknown>>(text: string, params: unknown[] = []) {
  if (!E2E.databaseUrl) throw new Error('sql() needs E2E_DATABASE_URL');
  const client = new pg.Client({ connectionString: E2E.databaseUrl });
  await client.connect();
  try { return (await client.query(text, params)).rows as T[]; } finally { await client.end(); }
}

/**
 * Counts in-flight requests of a browser context and waits for them to finish. Used before a context closes so a
 * request from one test (e.g. the public profile's scan call) can never reach the server after the next test's reset.
 */
function trackInflight(context: BrowserContext) {
  let inflight = 0;
  context.on('request', () => { inflight += 1; });
  const done = () => { inflight = Math.max(0, inflight - 1); };
  context.on('requestfinished', done);
  context.on('requestfailed', done);
  return async () => {
    const deadline = Date.now() + 15_000;
    let quietSince = Date.now();
    while (Date.now() < deadline) {
      if (inflight > 0) quietSince = Date.now();
      else if (Date.now() - quietSince >= 300) return; // no request for 300 ms
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`requests still in flight after 15 s (${inflight})`);
  };
}
type Fixtures = {
  cleanStore: void;
  /** Opens an extra, isolated browser context (another user). Every one is settled and closed in teardown — even when the test fails. */
  newUserContext: () => Promise<BrowserContext>;
};

export const test = base.extend<Fixtures>({
  // Runs first (auto) and is torn down last, after the contexts below have settled their requests and closed.
  cleanStore: [async ({}, use) => { await resetStore(); await use(); }, { auto: true }],
  context: async ({ context }, use) => {
    const settle = trackInflight(context);
    await use(context);
    await settle();
  },
  newUserContext: async ({ browser }: { browser: Browser }, use) => {
    const created: { context: BrowserContext; settle: () => Promise<void> }[] = [];
    await use(async () => {
      const context = await browser.newContext({ baseURL: E2E.baseURL, locale: 'ar-EG', timezoneId: 'Africa/Cairo' });
      created.push({ context, settle: trackInflight(context) });
      return context;
    });
    const errors: unknown[] = [];
    for (const { context, settle } of created) {
      try { await settle(); } catch (error) { errors.push(error); } finally { await context.close().catch(() => undefined); }
    }
    if (errors.length) throw errors[0];
  },
});
export { expect };

/** Opens a card's popup by clicking its (simple) table row; returns the dialog. */
export async function openCardPanel(page: Page, name: string | RegExp) {
  await page.getByRole('row', { name }).getByRole('button').first().click();
  const panel = page.getByRole('dialog', { name });
  await expect(panel).toBeVisible();
  return panel;
}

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

type CardInput = { doctorNameAr: string; specialty?: string; consentProfile?: boolean; publish?: boolean; doctorNameEn?: string; phone?: string; whatsapp?: string; email?: string; clinicAddress?: string; mapsUrl?: string; bio?: string; extras?: Record<string, unknown> };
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
export async function expectNoA11yViolations(page: Page, context: string, options: { include?: string; exclude?: string } = {}) {
  // Measure the settled UI: entry animations fade tiles in, and mid-fade colours would be reported as low contrast.
  await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => undefined))));
  let builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa']);
  if (options.include) builder = builder.include(options.include);
  if (options.exclude) builder = builder.exclude(options.exclude); // e.g. a third-party map iframe we do not control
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
