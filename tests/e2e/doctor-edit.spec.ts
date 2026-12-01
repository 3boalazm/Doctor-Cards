import { test, expect, login, createCard, findCard, openCardPanel, alertMessage, auditActions, expectNoA11yViolations, expectNoHorizontalOverflow, RICH_PROFILE } from './support/fixtures';
import type { Page } from '@playwright/test';

const CODE = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;
const otherCode = (code: string) => (code === 'AAAA-AAAA' ? 'BBBB-BBBB' : 'AAAA-AAAA');
async function signIn(doctor: Page, code: string) {
  await doctor.getByLabel('كود التعديل').fill(code);
  await doctor.getByRole('button', { name: 'دخول' }).click();
}

test.describe('P0 · doctor self-edit', () => {
  test('the admin issues an edit code; the doctor edits only their own card and the profile updates at once', async ({ page, newUserContext }) => {
    await login(page);
    const card = await createCard(page.request, { doctorNameAr: 'د. تعديل ذاتي', specialty: 'باطنة', consentProfile: true, publish: true });
    await page.reload();
    const panel = await openCardPanel(page, /د. تعديل ذاتي/);
    await panel.getByRole('button', { name: /صلاحية تعديل للدكتور/ }).click();
    const access = page.getByRole('dialog', { name: /كود تعديل الدكتور/ });
    await expect(access).toBeVisible();
    const code = (await access.locator('.pin-row b').innerText()).trim();
    expect(code).toMatch(CODE);
    const link = (await access.locator('.access-link').innerText()).trim();
    expect(link.endsWith(`/c/${card.token}/edit#code=${code}`), 'the ready link carries the code in the fragment only').toBe(true);
    await access.getByRole('button', { name: 'تمام' }).click();

    const doctorContext = await newUserContext();
    const doctor = await doctorContext.newPage();
    await doctor.goto(`/c/${card.token}`);
    await doctor.getByRole('link', { name: 'أنت الدكتور؟ عدّل بياناتك' }).click();
    await expect(doctor.getByRole('heading', { level: 1, name: 'ادخل لتعديل بياناتك' })).toBeVisible();
    await signIn(doctor, otherCode(code));
    await expect(alertMessage(doctor)).toContainText('غلط');
    await signIn(doctor, code.toLowerCase());
    await expect(doctor.getByRole('heading', { level: 1, name: 'بياناتك' })).toBeVisible();
    await expect(doctor.getByLabel('التخصص', { exact: true })).toHaveValue('باطنة');
    await doctor.getByLabel('التخصص', { exact: true }).fill('أمراض القلب');
    await doctor.getByRole('button', { name: 'حفظ التعديلات' }).click();
    await expect(doctor.getByRole('status').filter({ hasText: 'اتحفظ' })).toBeVisible();

    const patient = await (await newUserContext()).newPage();
    await patient.goto(`/c/${card.token}`);
    await expect(patient.getByText('أمراض القلب').first(), 'the change is live for patients').toBeVisible();

    await doctor.reload();
    await expect(doctor.getByRole('heading', { level: 1, name: 'بياناتك' }), 'the device stays signed in').toBeVisible();

    // The doctor session opens this card only, and nothing in the admin area.
    const other = await createCard(page.request, { doctorNameAr: 'د. كارت تاني', consentProfile: true, publish: true });
    expect((await doctorContext.request.get(`/api/cards/${other.token}/doctor`)).status()).toBe(401);
    expect((await doctorContext.request.put(`/api/cards/${other.token}/doctor`, { data: { doctorNameAr: 'تعديل غير مسموح', consentProfile: true } })).status()).toBe(401);
    expect((await doctorContext.request.get('/api/cards')).status()).toBe(401);
    expect((await doctorContext.request.patch(`/api/cards/${card.token}`, { data: { action: 'revoke' } })).status()).toBe(401);

    // A new code from the admin ends the doctor's current session.
    await page.reload();
    const again = await openCardPanel(page, /د. تعديل ذاتي/);
    page.once('dialog', (dialog) => void dialog.accept());
    await again.getByRole('button', { name: /كود تعديل جديد للدكتور/ }).click();
    await expect(page.getByRole('dialog', { name: /كود تعديل الدكتور/ })).toBeVisible();
    expect((await doctorContext.request.get(`/api/cards/${card.token}/doctor`)).status()).toBe(401);
    expect(await auditActions(page.request)).toEqual(expect.arrayContaining(['DOCTOR_ACCESS_GRANTED', 'DOCTOR_LOGIN_FAILED', 'DOCTOR_LOGIN', 'DOCTOR_UPDATED']));
  });

  test('a draft card goes live when its doctor saves with consent; revoking access signs the doctor out', async ({ page, newUserContext }) => {
    await login(page);
    const card = await createCard(page.request, { doctorNameAr: 'د. مسودة ذاتية' });
    expect(card.profileStatus).toBe('DRAFT');
    const { code } = await (await page.request.post(`/api/cards/${card.token}/doctor-access`)).json();

    const doctor = await (await newUserContext()).newPage();
    await doctor.setViewportSize({ width: 375, height: 812 });
    await doctor.goto(`/c/${card.token}/edit`);
    await expect(doctor.getByRole('heading', { level: 1, name: 'ادخل لتعديل بياناتك' })).toBeVisible();
    await expectNoA11yViolations(doctor, 'doctor-edit-login');
    await signIn(doctor, code);
    await expect(doctor.getByText('الصفحة هتتنشر أول ما تحفظ بموافقتك')).toBeVisible();
    await expectNoA11yViolations(doctor, 'doctor-edit-form');
    await expectNoHorizontalOverflow(doctor, 'doctor edit form (mobile)');

    await doctor.getByLabel('رقم الهاتف').fill('+201000000099');
    await doctor.getByRole('checkbox').last().check(); // profile consent
    await doctor.getByRole('button', { name: 'حفظ التعديلات' }).click();
    await expect(doctor.getByText('الصفحة منشورة')).toBeVisible();
    expect((await findCard(page.request, (c) => c.token === card.token)).profileStatus).toBe('PUBLISHED');

    expect((await page.request.delete(`/api/cards/${card.token}/doctor-access`)).status()).toBe(200);
    await doctor.getByLabel('التخصص', { exact: true }).fill('جلدية');
    await doctor.getByRole('button', { name: 'حفظ التعديلات' }).click();
    await expect(doctor.getByRole('heading', { level: 1, name: 'ادخل لتعديل بياناتك' })).toBeVisible();
    await expect(alertMessage(doctor)).toContainText('انتهت الجلسة');
    await signIn(doctor, code);
    await expect(alertMessage(doctor), 'a revoked code no longer works').toContainText('مفيهوش صلاحية');
  });

  test('the link from the admin pre-fills the code: the doctor only confirms', async ({ page, newUserContext }) => {
    await login(page);
    const card = await createCard(page.request, { doctorNameAr: 'د. رابط جاهز', consentProfile: true, publish: true });
    const { code } = await (await page.request.post(`/api/cards/${card.token}/doctor-access`)).json();
    const doctorContext = await newUserContext();
    const doctor = await doctorContext.newPage();
    const requested: string[] = [];
    doctor.on('request', (request) => requested.push(request.url()));
    await doctor.goto(`/c/${card.token}/edit#code=${code}`);
    await expect(doctor.getByRole('heading', { level: 1, name: 'كود التعديل جاهز' })).toBeVisible();
    await expect(doctor.getByLabel('كود التعديل')).toHaveValue(code);
    await expect.poll(() => doctor.evaluate(() => window.location.hash), { message: 'the code is removed from the address bar' }).toBe('');
    expect(requested.some((url) => url.includes(code)), 'the code never appears in a request URL').toBe(false);
    await expectNoA11yViolations(doctor, 'doctor-edit-link');
    await doctor.getByRole('button', { name: 'تأكيد الدخول' }).click();
    await expect(doctor.getByRole('heading', { level: 1, name: 'بياناتك' })).toBeVisible();
  });

  test('the doctor picks a page colour; profile, booking and directions use it and fill a desktop screen', async ({ page, newUserContext }) => {
    await login(page);
    const card = await createCard(page.request, { ...RICH_PROFILE, doctorNameAr: 'د. لون الصفحة', clinicAddress: 'المعادي، القاهرة', extras: { ...RICH_PROFILE.extras, hours: [6, 0, 1, 2, 3, 4, 5].map((day) => ({ day, open: true, from: '00:00', to: '23:30' })) } });
    const { code } = await (await page.request.post(`/api/cards/${card.token}/doctor-access`)).json();
    const doctor = await (await newUserContext()).newPage();
    await doctor.goto(`/c/${card.token}/edit#code=${code}`);
    await doctor.getByRole('button', { name: 'تأكيد الدخول' }).click();
    await expect(doctor.getByRole('heading', { level: 1, name: 'بياناتك' })).toBeVisible();
    await expect(doctor.getByRole('radio', { name: 'ليموني' }), 'lime is the default').toBeChecked();
    await expect(doctor.getByRole('group', { name: /لون صفحتك/ }).getByRole('radio')).toHaveCount(10);
    await doctor.getByRole('radio', { name: 'بنفسجي' }).check();
    await doctor.getByRole('button', { name: 'حفظ التعديلات' }).click();
    await expect(doctor.getByRole('status').filter({ hasText: 'اتحفظ' })).toBeVisible();
    await doctor.reload();
    await expect(doctor.getByRole('radio', { name: 'بنفسجي' }), 'the choice is saved').toBeChecked();

    const patient = await (await newUserContext()).newPage();
    await patient.context().route((url) => url.hostname.endsWith("google.com"), (route) => route.abort()); // the external map embed is not under test
    await patient.setViewportSize({ width: 1440, height: 900 });
    for (const path of ['', '/book', '/directions']) {
      await patient.goto(`/c/${card.token}${path}`);
      await expect(patient.locator('main.bento')).toHaveAttribute('style', /--b-lime:\s*#c4b5fd/);
      await expectNoHorizontalOverflow(patient, `desktop ${path || '/profile'}`);
    }
    await patient.goto(`/c/${card.token}`);
    const grid = await patient.locator('.b-grid').boundingBox();
    expect(grid!.width, 'the profile uses the wide screen').toBeGreaterThan(1200);
    await expect(patient.locator('.b-dock'), 'desktop shows the actions in the hero instead of the floating dock').toBeHidden();
    await expect(patient.getByRole('link', { name: 'احجز موعد' })).toBeVisible();
    await expectNoA11yViolations(patient, 'profile-desktop-violet');
    // An admin edit keeps the doctor's colour.
    const admin = await page.request.get(`/api/cards/${card.token}?mode=admin`);
    const current = await admin.json();
    expect(current.extras.theme).toBe('violet');
    const resave = await page.request.patch(`/api/cards/${card.token}`, { data: { ...current, specialty: 'قلب وأوعية' } });
    expect(resave.ok()).toBeTruthy();
    expect((await (await page.request.get(`/api/cards/${card.token}?mode=admin`)).json()).extras.theme).toBe('violet');
  });

  test('there is no edit page for unknown or not-yet-activated cards', async ({ page }) => {
    expect((await page.goto('/c/not-a-real-token/edit'))?.status()).toBe(404);
    await login(page);
    const blank = await (await page.request.post('/api/cards/bulk', { data: { count: 1 } })).json();
    expect((await page.goto(`/c/${blank.cards[0].token}/edit`))?.status()).toBe(404);
    expect((await page.request.post(`/api/cards/${blank.cards[0].token}/doctor-access`)).status(), 'no edit code before activation').toBe(409);
  });
});
