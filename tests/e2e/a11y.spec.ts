import { test, expect, login, createCard, expectNoA11yViolations, openCardPanel, RICH_PROFILE } from './support/fixtures';

// Automated WCAG 2.1 A/AA checks with axe-core. A clean axe run is necessary, not sufficient:
// keyboard, focus and dialog behaviour are covered in keyboard.spec.ts, and screen-reader passes stay manual.
const VIEWPORTS = [{ width: 390, height: 844 }, { width: 1440, height: 900 }];

for (const viewport of VIEWPORTS) {
  test.describe(`P1 · axe WCAG 2.1 AA @${viewport.width}px`, () => {
    test.use({ viewport });

    test('login screen', async ({ page }) => {
      await page.goto('/');
      await expect(page.getByRole('button', { name: 'دخول لوحة الإدارة' })).toBeVisible();
      await expectNoA11yViolations(page, `login-${viewport.width}`);
    });

    test('dashboard views', async ({ page }) => {
      await login(page);
      await createCard(page.request, { ...RICH_PROFILE });
      await createCard(page.request, { doctorNameAr: 'د. مسودة اختبار', consentProfile: false, publish: false });
      await page.reload();
      await expect(page.getByRole('row', { name: /د. سارة اختبار/ })).toBeVisible();
      await expectNoA11yViolations(page, `overview-${viewport.width}`);
      for (const view of ['التحليلات', 'سجل النشاط', 'المستخدمون']) {
        await page.getByRole('button', { name: view }).click();
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await expectNoA11yViolations(page, `${view}-${viewport.width}`);
      }
    });

    test('dialogs: wizard steps, blank cards, PINs, QR', async ({ page }) => {
      await login(page);
      await page.getByRole('button', { name: 'إضافة دكتور' }).click();
      const wizard = page.getByRole('dialog', { name: 'إضافة دكتور' });
      await wizard.getByLabel('اسم الدكتور بالعربي *').fill('د. حوار اختبار');
      for (let step = 0; step < 4; step++) {
        await expectNoA11yViolations(page, `wizard-step${step + 1}-${viewport.width}`, { include: '.modal-backdrop' });
        if (step < 3) await wizard.getByRole('button', { name: /التالي/ }).click();
      }
      await page.keyboard.press('Escape');
      await expect(wizard).toBeHidden();

      await page.getByRole('button', { name: 'توليد كروت فارغة' }).first().click();
      const bulk = page.getByRole('dialog', { name: 'توليد كروت غير مفعّلة' });
      await expectNoA11yViolations(page, `bulk-${viewport.width}`, { include: '.modal-backdrop' });
      await bulk.getByLabel(/عدد الكروت/).fill('2');
      await bulk.getByRole('button', { name: /توليد الكروت/ }).click();
      await expect(page.getByRole('dialog').filter({ hasText: 'ACTIVATION PINS' })).toBeVisible();
      await expectNoA11yViolations(page, `pins-${viewport.width}`, { include: '.modal-backdrop' });
      await page.getByRole('button', { name: /حفظت الأكواد/ }).click();

      const panel = await openCardPanel(page, /كارت غير مفعّل/);
      await expectNoA11yViolations(page, `card-panel-${viewport.width}`, { include: '.modal-backdrop' });
      await panel.getByRole('button', { name: 'عرض QR' }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expectNoA11yViolations(page, `qr-${viewport.width}`, { include: '.modal-backdrop' });
    });

    test('public profile (Arabic and English), claim form and unavailable page', async ({ page }) => {
      await login(page);
      const card = await createCard(page.request, { ...RICH_PROFILE });
      const blank = await (await page.request.post('/api/cards/bulk', { data: { count: 1 } })).json();
      const blankToken = blank.cards[0].token as string;

      await page.goto(`/c/${card.token}`);
      await expect(page.getByRole('heading', { level: 1, name: /د. سارة اختبار/ })).toBeVisible();
      await expectNoA11yViolations(page, `profile-ar-${viewport.width}`);
      await page.getByRole('button', { name: 'EN' }).click();
      await expect(page.locator('main[lang="en"]')).toBeVisible();
      await expectNoA11yViolations(page, `profile-en-${viewport.width}`);

      await page.goto(`/c/${blankToken}`);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      await expectNoA11yViolations(page, `claim-${viewport.width}`);

      await page.goto('/c/this-token-does-not-exist');
      await expectNoA11yViolations(page, `not-found-${viewport.width}`);
    });

    test('print proof page', async ({ page }) => {
      await login(page);
      const card = await createCard(page.request, { ...RICH_PROFILE });
      await page.goto(`/print/${card.token}`);
      await expect(page.getByRole('button', { name: /طباعة \/ حفظ PDF/ })).toBeVisible();
      await expectNoA11yViolations(page, `print-${viewport.width}`);
    });
  });
}
