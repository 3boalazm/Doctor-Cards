import { test, expect, login, findCard, auditActions, openCardPanel } from './support/fixtures';

test.describe('P0 · doctor lifecycle: draft → consent → publish → withdraw', () => {
  test('a draft stays private until consent + publish, and withdrawing consent unpublishes it', async ({ page }) => {
    const name = 'د. دورة حياة اختبار';
    await login(page);

    // 1. Create through the wizard without consent → saved as a draft.
    await page.getByRole('button', { name: 'إضافة دكتور' }).click();
    const wizard = page.getByRole('dialog', { name: 'إضافة دكتور' });
    await expect(wizard).toBeVisible();
    await wizard.getByLabel('اسم الدكتور بالعربي *').fill(name);
    await wizard.getByLabel('التخصص').fill('باطنة');
    for (let step = 0; step < 3; step++) await wizard.getByRole('button', { name: /التالي/ }).click();
    await expect(wizard.getByRole('radio', { name: /نشر البروفايل الآن/ })).toBeDisabled();
    await wizard.getByRole('button', { name: /حفظ كمسودة/ }).click();
    await expect(wizard).toBeHidden();

    const row = page.getByRole('row', { name: new RegExp(name) });
    await expect(row).toContainText('مسودة');
    const card = await findCard(page.request, (c) => c.doctorNameAr === name);
    expect((await page.request.get(`/c/${card.token}`)).status(), 'a draft has no public page').toBe(404);
    expect((await page.request.get(`/api/cards/${card.token}`)).status(), 'nor public API').toBe(404);

    // 2. Record consent and publish on save.
    await (await openCardPanel(page, new RegExp(name))).getByRole('button', { name: 'تعديل البروفايل' }).click();
    const editor = page.getByRole('dialog', { name: 'تعديل البروفايل' });
    await editor.getByRole('button', { name: /المراجعة والنشر/ }).click();
    await editor.getByRole('checkbox', { name: /أقر بأن الدكتور وافق/ }).check();
    await editor.getByRole('checkbox', { name: /انشر البروفايل عند الحفظ/ }).check();
    await editor.getByRole('button', { name: /حفظ التعديلات/ }).click();
    await expect(editor).toBeHidden();
    await expect(row).toContainText('منشور');

    await page.goto(`/c/${card.token}`);
    await expect(page.getByRole('heading', { level: 1, name: new RegExp(name) })).toBeVisible();
    await page.goto('/');

    // 3. Withdraw consent → automatically unpublished, public page gone.
    await (await openCardPanel(page, new RegExp(name))).getByRole('button', { name: 'تعديل البروفايل' }).click();
    const withdraw = page.getByRole('dialog', { name: 'تعديل البروفايل' });
    await withdraw.getByRole('button', { name: /المراجعة والنشر/ }).click();
    await withdraw.getByRole('checkbox', { name: /أقر بأن الدكتور وافق/ }).uncheck();
    await withdraw.getByRole('button', { name: /حفظ التعديلات/ }).click();
    await expect(withdraw).toBeHidden();
    await expect(page.getByRole('row', { name: new RegExp(name) })).toContainText('غير منشور');
    expect((await page.request.get(`/c/${card.token}`)).status(), 'withdrawn consent removes the public page').toBe(404);

    const actions = await auditActions(page.request);
    for (const action of ['CARD_CREATED', 'CONSENT_GRANTED', 'PROFILE_PUBLISHED', 'CONSENT_WITHDRAWN']) expect(actions, `audit must contain ${action}`).toContain(action);
  });
});
