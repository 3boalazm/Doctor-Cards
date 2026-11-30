import { readFile } from 'node:fs/promises';
import { test, expect, login, createCard, openCardPanel, expectNoA11yViolations, alertMessage, RICH_PROFILE } from './support/fixtures';

const everyDay = [0, 1, 2, 3, 4, 5, 6].map((day) => ({ day, open: true, from: '09:00', to: '21:00' }));
const CLINIC = {
  ...RICH_PROFILE, doctorNameAr: 'د. حجز اختبار', whatsapp: '+20 100 555 0101', clinicAddress: 'العبور، القليوبية',
  extras: { ...RICH_PROFILE.extras, bookingUrl: '', hours: everyDay, fees: { consultation: '1500', followUp: '900' } },
};

test.describe('Patient booking, ticket and directions', () => {
  test('a patient books from the profile, keeps a ticket image, and the clinic sees the request', async ({ page, newUserContext }) => {
    await login(page);
    const card = await createCard(page.request, CLINIC);

    const patientContext = await newUserContext();
    const patient = await patientContext.newPage();
    await patient.goto(`/c/${card.token}`);
    await patient.getByRole('link', { name: /احجز موعد/ }).click();
    await expect(patient).toHaveURL(new RegExp(`/c/${card.token}/book$`));
    await expect(patient.getByRole('heading', { level: 1, name: 'احجز موعد' })).toBeVisible();
    await expectNoA11yViolations(patient, 'booking-form');

    // Validation is visible and announced.
    await patient.locator('.b-day').nth(1).click();
    await patient.locator('.b-slot').first().click();
    await patient.getByLabel('اسم المريض').fill('مريض المتصفح');
    await patient.getByLabel('رقم الموبايل').fill('01012345678');
    await patient.getByRole('button', { name: /أكّد طلب الحجز/ }).click();
    await expect(alertMessage(patient)).toContainText('توافق');

    await patient.getByRole('checkbox').check();
    await patient.getByRole('button', { name: /أكّد طلب الحجز/ }).click();
    const ticket = patient.locator('.b-ticket');
    await expect(ticket).toBeVisible();
    const code = (await ticket.locator('.b-ticket-code').innerText()).trim();
    expect(code).toMatch(/^BK-[A-Z0-9]{5}$/);
    await expect(ticket).toContainText('مريض');
    await expect(ticket).toContainText('العبور');
    await expectNoA11yViolations(patient, 'ticket');

    // The ticket image downloads as a real PNG.
    const downloadPromise = patient.waitForEvent('download');
    await patient.getByRole('button', { name: /احفظ التذكرة صورة/ }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(`ticket-${code}.png`);
    const png = await readFile((await download.path())!);
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect(png.length).toBeGreaterThan(20_000);

    // "Send to the doctor" is a WhatsApp message to the doctor's number with the request details.
    const wa = await patient.getByRole('link', { name: /ابعتها للدكتور واتساب/ }).getAttribute('href');
    expect(wa).toContain('wa.me/201005550101');
    expect(decodeURIComponent(wa!)).toContain(code);
    expect(decodeURIComponent(wa!)).toContain('01012345678');

    // The ticket stays on the patient's device.
    await patient.reload();
    await expect(patient.getByText('عندك تذكرة محفوظة')).toBeVisible();
    await patient.getByRole('button', { name: 'افتح التذكرة' }).click();
    await expect(patient.locator('.b-ticket-code')).toHaveText(code);

    // The clinic sees the request in the card popup.
    await page.reload();
    const panel = await openCardPanel(page, /د. حجز اختبار/);
    const bookings = panel.getByRole('region', { name: 'طلبات الحجز' });
    await expect(bookings).toContainText('مريض المتصفح');
    await expect(bookings).toContainText(code);
    await expect(bookings.getByRole('link', { name: '01012345678' })).toHaveAttribute('href', 'tel:01012345678');
  });

  test('the place tile opens a map-first directions page', async ({ page, newUserContext }) => {
    await login(page);
    const card = await createCard(page.request, { ...CLINIC, mapsUrl: 'https://maps.app.goo.gl/example' });
    const context = await newUserContext();
    const patient = await context.newPage();
    await patient.goto(`/c/${card.token}`);
    await patient.getByRole('link', { name: /الاتجاهات/ }).click();
    await expect(patient).toHaveURL(new RegExp(`/c/${card.token}/directions$`));
    const map = patient.frameLocator('iframe[title="خريطة موقع العيادة"]');
    expect(map).toBeTruthy();
    await expect(patient.locator('iframe[title="خريطة موقع العيادة"]')).toHaveAttribute('src', /google\.com\/maps\?q=/);
    await expect(patient.getByRole('link', { name: 'وصّلني' })).toHaveAttribute('href', 'https://maps.app.goo.gl/example');
    await expect(patient.getByRole('link', { name: 'احجز' })).toHaveAttribute('href', `/c/${card.token}/book`);
    await expectNoA11yViolations(patient, 'directions', { exclude: 'iframe' });
  });

  test('unpublished cards have no booking or directions page', async ({ page }) => {
    await login(page);
    const draft = await createCard(page.request, { ...CLINIC, consentProfile: false, publish: false });
    expect((await page.request.get(`/c/${draft.token}/book`)).status()).toBe(404);
    expect((await page.request.get(`/c/${draft.token}/directions`)).status()).toBe(404);
  });
});
