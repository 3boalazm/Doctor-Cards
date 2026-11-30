import { test, expect, login, createCard, findCard, auditActions, readDownload } from './support/fixtures';

test.describe('P1 · print lifecycle and CSV export', () => {
  test('printing is recorded as READY_FOR_PRINT and becomes PRINTED only after explicit confirmation', async ({ page }) => {
    await login(page);
    const card = await createCard(page.request, { doctorNameAr: 'د. طباعة اختبار', consentProfile: true, publish: true });
    await page.addInitScript(() => { (window as unknown as { print: () => void }).print = () => { (window as unknown as { __printed: number }).__printed = ((window as unknown as { __printed?: number }).__printed ?? 0) + 1; }; });
    await page.goto(`/print/${card.token}`);
    await page.getByRole('button', { name: /طباعة \/ حفظ PDF/ }).click();
    await expect(page.getByRole('status').filter({ hasText: 'هل اكتملت فعليًا' })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __printed?: number }).__printed)).toBe(1);
    expect((await findCard(page.request, (c) => c.token === card.token)).printStatus, 'not PRINTED before confirmation').toBe('READY_FOR_PRINT');

    await page.getByRole('button', { name: 'نعم، ثبت الطباعة' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'تم تأكيد الطباعة' })).toBeVisible();
    expect((await findCard(page.request, (c) => c.token === card.token)).printStatus).toBe('PRINTED');
    expect(await auditActions(page.request)).toEqual(expect.arrayContaining(['PRINT_JOB', 'PRINT_CONFIRMED']));
  });

  test('a cancelled print leaves the card unprinted', async ({ page }) => {
    await login(page);
    const card = await createCard(page.request, { doctorNameAr: 'د. إلغاء طباعة', consentProfile: true, publish: true });
    await page.addInitScript(() => { (window as unknown as { print: () => void }).print = () => undefined; });
    await page.goto(`/print/${card.token}`);
    await page.getByRole('button', { name: /طباعة \/ حفظ PDF/ }).click();
    await page.getByRole('button', { name: /لا — هلغي/ }).click();
    expect((await findCard(page.request, (c) => c.token === card.token)).printStatus).not.toBe('PRINTED');
  });

  test('CSV export neutralises spreadsheet formulas', async ({ page }) => {
    await login(page);
    // Every spreadsheet formula trigger (= + - @), also behind leading tab / carriage return / spaces.
    const payloads = [
      { doctorNameAr: '=HYPERLINK("http://evil.example","x")', specialty: '+SUM(1,1)' },
      { doctorNameAr: '-2+3+cmd|"/C calc"!A0', specialty: '@SUM(1,1)' },
      { doctorNameAr: '\t=1+1', specialty: '\r=2+2' },
      { doctorNameAr: '  =3+3', specialty: 'آمن' },
    ];
    for (const payload of payloads) await createCard(page.request, { ...payload, consentProfile: false, publish: false });
    await page.reload();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'تصدير CSV' }).click();
    const csv = await readDownload(await downloadPromise);
    const dangerous = /^[\t\r ]*[=+\-@]/;
    // Inputs may be trimmed by the API; compare against what was actually stored.
    const stored = new Set<string>();
    const body = await (await page.request.get('/api/cards')).json();
    for (const card of (Array.isArray(body) ? body : body.cards ?? []) as { doctorNameAr: string; specialty: string }[]) { stored.add(card.doctorNameAr); stored.add(card.specialty); }
    const triggers = [...stored].filter((value) => dangerous.test(value));
    expect(triggers.length, 'formula payloads reached the store').toBeGreaterThanOrEqual(4);
    for (const value of triggers) expect(csv, `${JSON.stringify(value)} must be exported as text`).toContain(`"'${value.replaceAll('"', '""')}"`);
    // No quoted cell may start (after optional whitespace/control characters) with a formula trigger.
    for (const match of csv.matchAll(/"((?:[^"]|"")*)"/g)) expect(match[1], `unescaped formula cell: ${JSON.stringify(match[1])}`).not.toMatch(dangerous);
  });
});
