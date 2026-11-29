import { test, expect, login, alertMessage, OPERATOR } from './support/fixtures';
import { E2E } from './support/env';

test.describe('P0 · admin authentication, roles and session revocation', () => {
  test('a wrong password is rejected with a visible error and no session', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('اسم المستخدم').fill('admin');
    await page.getByLabel('كلمة المرور').fill('definitely-not-the-password');
    await page.getByRole('button', { name: 'دخول لوحة الإدارة' }).click();
    await expect(alertMessage(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'دخول لوحة الإدارة' })).toBeVisible();
    expect((await page.request.get('/api/cards')).status()).toBe(401);
  });

  test('the owner signs in, sees owner-only navigation, and signs out', async ({ page }) => {
    await login(page);
    await expect(page.getByRole('button', { name: 'المستخدمون' })).toBeVisible();
    await page.getByRole('button', { name: 'تسجيل الخروج' }).first().click();
    await expect(page.getByRole('button', { name: 'دخول لوحة الإدارة' })).toBeVisible();
    expect((await page.request.get('/api/cards')).status()).toBe(401);
  });

  test('an operator has no owner powers, and disabling the account revokes the live session', async ({ page, browser }) => {
    await login(page);
    await page.getByRole('button', { name: 'المستخدمون' }).click();
    const form = page.locator('form.team-form');
    await form.getByLabel('اسم المستخدم').fill(OPERATOR.username);
    await form.getByLabel('الاسم المعروض').fill(OPERATOR.displayName);
    await form.getByLabel(/كلمة المرور/).fill(OPERATOR.password);
    await form.getByLabel('الدور').selectOption('OPERATOR');
    await form.getByRole('button', { name: 'إضافة المستخدم' }).click();
    const row = page.locator('.team-row', { hasText: OPERATOR.username });
    await expect(row).toBeVisible();

    const operatorContext = await browser.newContext({ baseURL: E2E.baseURL, locale: 'ar-EG' });
    const operator = await operatorContext.newPage();
    await login(operator, OPERATOR.username, OPERATOR.password);
    await expect(operator.getByRole('button', { name: 'المستخدمون' })).toHaveCount(0);
    expect((await operator.request.get('/api/admins')).status(), 'operators cannot list admins').toBe(403);
    expect((await operator.request.get('/api/cards')).status(), 'operators can run card operations').toBe(200);

    await row.getByRole('button', { name: 'إيقاف' }).click();
    await expect(row.getByRole('button', { name: 'إعادة تفعيل' })).toBeVisible();
    expect((await operator.request.get('/api/cards')).status(), 'the disabled operator’s existing session is rejected immediately').toBe(401);
    await operator.reload();
    await expect(operator.getByRole('button', { name: 'دخول لوحة الإدارة' })).toBeVisible();
    await operator.getByLabel('اسم المستخدم').fill(OPERATOR.username);
    await operator.getByLabel('كلمة المرور').fill(OPERATOR.password);
    await operator.getByRole('button', { name: 'دخول لوحة الإدارة' }).click();
    await expect(alertMessage(operator)).toBeVisible();
    await operatorContext.close();
  });
});
