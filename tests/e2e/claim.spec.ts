import { test, expect, login, findCard, alertMessage, expectNoA11yViolations } from './support/fixtures';
import type { Page } from '@playwright/test';

async function generateBlankCard(page: Page) {
  await page.getByRole('button', { name: 'توليد كروت فارغة' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'توليد كروت غير مفعّلة' });
  await dialog.getByLabel(/عدد الكروت/).fill('1');
  await dialog.getByRole('button', { name: /توليد الكروت/ }).click();
  const pins = page.getByRole('dialog').filter({ hasText: 'ACTIVATION PINS' });
  await expect(pins).toBeVisible();
  const pinRow = pins.locator('.pin-row').first();
  const serial = (await pinRow.locator('.serial').innerText()).trim();
  const pin = (await pinRow.locator('b').innerText()).trim();
  expect(pin).toMatch(/^\d{6}$/);
  await pins.getByRole('button', { name: /حفظت الأكواد/ }).click();
  await expect(pins).toBeHidden();
  const card = await findCard(page.request, (c) => c.serial === serial);
  return { serial, pin, token: card.token };
}
const wrongPin = (pin: string) => (pin === '000000' ? '111111' : '000000');

test.describe('P0 · blank cards: PIN-gated claim and lockout', () => {
  test('a doctor cannot claim with a wrong PIN and can with the printed PIN', async ({ page, newUserContext }) => {
    await login(page);
    const { pin, token } = await generateBlankCard(page);

    const doctorContext = await newUserContext();
    const doctor = await doctorContext.newPage();
    await doctor.goto(`/c/${token}`);
    await expect(doctor.getByRole('heading', { level: 1, name: 'فعّل كارتك التعريفي' })).toBeVisible();
    await doctor.getByLabel('اسم الدكتور بالعربي *').fill('د. مفعّل اختبار');
    await doctor.getByLabel('كود التفعيل *').fill(wrongPin(pin));
    await doctor.getByRole('checkbox').last().check();
    await doctor.getByRole('button', { name: /تفعيل الكارت ونشر البروفايل/ }).click();
    await expect(alertMessage(doctor)).toBeVisible();

    await doctor.getByLabel('كود التفعيل *').fill(pin);
    await doctor.getByRole('button', { name: /تفعيل الكارت ونشر البروفايل/ }).click();
    // Activation hands the doctor a personal edit code (shown once) and signs this device in for editing.
    await expect(doctor.getByRole('heading', { level: 1, name: 'كارتك اتفعّل' })).toBeVisible();
    expect((await doctor.locator('.edit-code-box b').innerText()).trim()).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    await expectNoA11yViolations(doctor, 'claim-done');
    await doctor.getByRole('button', { name: 'عرض البروفايل' }).click();
    await expect(doctor.getByRole('heading', { level: 1, name: /د. مفعّل اختبار/ })).toBeVisible();
    await doctor.goto(`/c/${token}/edit`);
    await expect(doctor.getByRole('heading', { level: 1, name: 'بياناتك' })).toBeVisible();
    await expect(doctor.getByLabel('اسم الدكتور بالعربي *')).toHaveValue('د. مفعّل اختبار');

    const card = await findCard(page.request, (c) => c.token === token);
    expect(card.status).toBe('ACTIVE');
  });

  test('eight wrong PINs lock the card; the correct PIN is then refused', async ({ page, newUserContext }) => {
    await login(page);
    const { pin, token } = await generateBlankCard(page);
    const doctorContext = await newUserContext();
    const attempt = (claimPin: string) => doctorContext.request.post(`/api/cards/${token}/claim`, { data: { doctorNameAr: 'محاولة', consentProfile: true, claimPin } });
    for (let i = 0; i < 8; i++) expect((await attempt(wrongPin(pin))).status(), `wrong attempt ${i + 1}`).toBeGreaterThanOrEqual(400);

    const doctor = await doctorContext.newPage();
    await doctor.goto(`/c/${token}`);
    await doctor.getByLabel('اسم الدكتور بالعربي *').fill('د. بعد القفل');
    await doctor.getByLabel('كود التفعيل *').fill(pin);
    await doctor.getByRole('checkbox').last().check();
    await doctor.getByRole('button', { name: /تفعيل الكارت ونشر البروفايل/ }).click();
    await expect(alertMessage(doctor)).toContainText(/قفل/);
    expect((await findCard(page.request, (c) => c.token === token)).status, 'the card stays unclaimed').toBe('UNCLAIMED');
  });
});
