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
    const payload = '=HYPERLINK("http://evil.example","x")';
    await createCard(page.request, { doctorNameAr: payload, specialty: '+SUM(1,1)', consentProfile: false, publish: false });
    await page.reload();
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'تصدير CSV' }).click();
    const csv = await readDownload(await downloadPromise);
    expect(csv).toContain(`'=HYPERLINK`);
    expect(csv).toContain(`'+SUM(1,1)`);
    for (const line of csv.split(/\r?\n/)) for (const cell of line.split(',')) expect(cell.replace(/^"/, ''), `unescaped formula cell: ${cell}`).not.toMatch(/^[=+\-@]/);
  });
});
