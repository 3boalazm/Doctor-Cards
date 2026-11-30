import { test, expect, login, createCard, findCard, auditActions, openCardPanel, OPERATOR, RICH_PROFILE } from './support/fixtures';

test.describe('Card popup and permanent delete', () => {
  test('a simple row opens the card popup with every action labelled', async ({ page }) => {
    await login(page);
    await createCard(page.request, { ...RICH_PROFILE });
    await page.reload();
    const row = page.getByRole('row', { name: /د. سارة اختبار/ });
    await expect(row).toContainText('AZM');
    await expect(row.getByRole('button'), 'the row itself has a single button (open)').toHaveCount(1);

    await row.click(); // clicking anywhere on the row opens it
    const panel = page.getByRole('dialog', { name: /د. سارة اختبار/ });
    await expect(panel).toBeVisible();
    for (const label of ['عرض QR', 'فتح البروفايل', 'معاينة الطباعة', 'تعديل البروفايل', 'إلغاء نشر البروفايل', 'إيقاف الكارت', 'تسجيل التسليم', 'نسخ الرابط', 'إلغاء الكارت', 'حذف الكارت نهائيًا']) {
      await expect(panel.locator('.panel-action', { hasText: label }).first(), `"${label}" is shown as text next to its icon`).toBeVisible();
    }

    // Actions work from the popup and the popup reflects the new state.
    await panel.getByRole('button', { name: 'إيقاف الكارت' }).click();
    await expect(panel.getByRole('button', { name: 'تفعيل الكارت' })).toBeVisible();
    await expect(row).toContainText('موقوف');
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
  });

  test('the owner deletes a card permanently after typing its serial', async ({ page }) => {
    await login(page);
    const created = await createCard(page.request, { doctorNameAr: 'د. حذف نهائي', consentProfile: true, publish: true });
    await page.reload();
    const panel = await openCardPanel(page, /د. حذف نهائي/);
    await panel.getByRole('button', { name: /حذف الكارت نهائيًا/ }).click();
    const confirm = panel.getByLabel(/للتأكيد/);
    await expect(confirm).toBeFocused();
    const deleteButton = panel.getByRole('button', { name: /حذف نهائي/ });
    await expect(deleteButton).toBeDisabled();
    await confirm.fill('AZM-WRONG');
    await expect(deleteButton, 'a wrong serial keeps the button disabled').toBeDisabled();
    await confirm.fill(created.serial);
    await deleteButton.click();
    await expect(panel).toBeHidden();
    await expect(page.getByRole('row', { name: /د. حذف نهائي/ })).toHaveCount(0);
    expect((await page.request.get(`/c/${created.token}`)).status(), 'the public page is gone').toBe(404);
    expect((await page.request.get('/api/cards')).ok()).toBeTruthy();
    expect(await auditActions(page.request)).toContain('CARD_DELETED');
  });

  test('an operator does not see permanent delete and the API refuses it', async ({ page, newUserContext }) => {
    await login(page);
    const created = await createCard(page.request, { doctorNameAr: 'د. محمي من الحذف' });
    const operatorResponse = await page.request.post('/api/admins', { data: { username: OPERATOR.username, displayName: OPERATOR.displayName, password: OPERATOR.password, role: 'OPERATOR' } });
    expect(operatorResponse.status()).toBe(201);

    const context = await newUserContext();
    const operator = await context.newPage();
    await login(operator, OPERATOR.username, OPERATOR.password);
    const panel = await openCardPanel(operator, /د. محمي من الحذف/);
    await expect(panel.locator('.panel-action', { hasText: 'إلغاء الكارت' })).toBeVisible();
    await expect(panel.locator('.panel-action', { hasText: 'حذف الكارت نهائيًا' })).toHaveCount(0);
    const refused = await operator.request.delete(`/api/cards/${created.token}`, { data: { confirmSerial: created.serial } });
    expect(refused.status()).toBe(403);
    expect((await findCard(page.request, (c) => c.token === created.token)).serial).toBe(created.serial);
  });
});
