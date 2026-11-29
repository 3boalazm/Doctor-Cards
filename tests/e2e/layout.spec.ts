import { test, expect, login, createCard, expectNoHorizontalOverflow, RICH_PROFILE } from './support/fixtures';

const VIEWPORTS = [{ width: 360, height: 780 }, { width: 390, height: 844 }, { width: 1440, height: 900 }];

for (const viewport of VIEWPORTS) {
  test.describe(`P1 · RTL / LTR layout @${viewport.width}px`, () => {
    test.use({ viewport });

    test('admin (RTL): login, dashboard with data, wizard, team view — no horizontal overflow', async ({ page }) => {
      await page.goto('/');
      await expect(page.locator('html')).toHaveAttribute('dir', 'rtl');
      await expect(page.locator('html')).toHaveAttribute('lang', 'ar');
      await expectNoHorizontalOverflow(page, 'login');
      await login(page);
      for (let i = 0; i < 3; i++) await createCard(page.request, { ...RICH_PROFILE, doctorNameAr: `${RICH_PROFILE.doctorNameAr} ${i + 1}` });
      await page.reload();
      await expect(page.getByRole('row', { name: /د. سارة اختبار 1/ })).toBeVisible();
      await expectNoHorizontalOverflow(page, 'dashboard');
      await page.getByRole('button', { name: 'إضافة دكتور' }).click();
      const wizard = page.getByRole('dialog', { name: 'إضافة دكتور' });
      await wizard.getByLabel('اسم الدكتور بالعربي *').fill('د. تخطيط');
      for (let step = 0; step < 4; step++) {
        await expectNoHorizontalOverflow(page, `wizard step ${step + 1}`);
        const box = await wizard.boundingBox();
        expect(box && box.x >= -1 && box.x + box.width <= viewport.width + 1, `wizard step ${step + 1} fits the viewport`).toBeTruthy();
        if (step < 3) await wizard.getByRole('button', { name: /التالي/ }).click();
      }
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'المستخدمون' }).click();
      await expectNoHorizontalOverflow(page, 'team');
    });

    test('public profile in Arabic (RTL) and English (LTR), and claim form — no horizontal overflow', async ({ page }) => {
      await login(page);
      const card = await createCard(page.request, { ...RICH_PROFILE });
      const blank = await (await page.request.post('/api/cards/bulk', { data: { count: 1 } })).json();

      await page.goto(`/c/${card.token}`);
      const main = page.locator('main.doctor-profile-page');
      await expect(main).toHaveAttribute('dir', 'rtl');
      await expect(main).toHaveAttribute('lang', 'ar');
      await expectNoHorizontalOverflow(page, 'profile ar');
      await page.getByRole('button', { name: 'EN' }).click();
      await expect(main).toHaveAttribute('dir', 'ltr');
      await expect(main).toHaveAttribute('lang', 'en');
      await expect(page.getByRole('heading', { level: 1, name: /Dr. Sara Test|د. سارة اختبار/ })).toBeVisible();
      await expectNoHorizontalOverflow(page, 'profile en');

      await page.goto(`/c/${blank.cards[0].token}`);
      await expectNoHorizontalOverflow(page, 'claim form');
    });
  });
}
