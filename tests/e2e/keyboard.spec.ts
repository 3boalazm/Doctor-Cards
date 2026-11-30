import { test, expect, login, createCard, openCardPanel, RICH_PROFILE } from './support/fixtures';
import { E2E } from './support/env';
import type { Locator, Page } from '@playwright/test';

/** A focused control must show a visible indicator (outline or box-shadow ring). */
async function expectVisibleFocus(locator: Locator, label: string) {
  await expect(locator, `${label} should be focused`).toBeFocused();
  const style = await locator.evaluate((el) => { const s = getComputedStyle(el); return { outline: s.outlineStyle, width: parseFloat(s.outlineWidth), shadow: s.boxShadow }; });
  expect((style.outline !== 'none' && style.width > 0) || style.shadow !== 'none', `${label} needs a visible focus indicator (got ${JSON.stringify(style)})`).toBeTruthy();
}
const activeInside = (page: Page, selector: string) => page.evaluate((sel) => Boolean(document.querySelector(sel)?.contains(document.activeElement)), selector);

test.describe('P1 · keyboard, focus and dialog management', () => {
  test('sign in with the keyboard only', async ({ page }) => {
    // The session check runs in a mount effect, so its response proves React has hydrated the form;
    // keystrokes typed before hydration would be reset.
    const hydrated = page.waitForResponse((r) => r.url().endsWith('/api/auth') && r.request().method() === 'GET');
    await page.goto('/');
    await hydrated;
    const username = page.getByLabel('اسم المستخدم');
    await expect(username).toBeFocused();
    await page.keyboard.press('ControlOrMeta+A'); // the field is pre-filled with "admin"; replace it like a keyboard user would
    await page.keyboard.type('admin');
    await expect(username).toHaveValue('admin');
    await page.keyboard.press('Tab');
    await expectVisibleFocus(page.getByLabel('كلمة المرور'), 'password field');
    await page.keyboard.type(E2E.ownerPassword);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('heading', { level: 1, name: /مرحبًا/ })).toBeVisible();
  });

  test('dialogs take focus, trap Tab, close on Escape and return focus to the opener', async ({ page }) => {
    await login(page);
    const opener = page.getByRole('button', { name: 'إضافة دكتور' });
    await opener.focus();
    await expectVisibleFocus(opener, '“إضافة دكتور” button');
    await page.keyboard.press('Enter');
    const wizard = page.getByRole('dialog', { name: 'إضافة دكتور' });
    await expect(wizard).toBeVisible();
    await expect(wizard).toHaveAttribute('aria-modal', 'true');
    expect(await activeInside(page, '[role="dialog"]'), 'focus moves into the dialog').toBe(true);
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      expect(await activeInside(page, '[role="dialog"]'), `Tab #${i + 1} stays inside the dialog`).toBe(true);
    }
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press('Shift+Tab');
      expect(await activeInside(page, '[role="dialog"]'), `Shift+Tab #${i + 1} stays inside the dialog`).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(wizard).toBeHidden();
    await expect(opener, 'focus returns to the opener').toBeFocused();

    const bulkOpener = page.getByRole('button', { name: 'توليد كروت فارغة' }).first();
    await bulkOpener.focus();
    await page.keyboard.press('Enter');
    const bulk = page.getByRole('dialog', { name: 'توليد كروت غير مفعّلة' });
    await expect(bulk.getByLabel(/عدد الكروت/)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(bulk).toBeHidden();
    await expect(bulkOpener).toBeFocused();
  });

  test('every dialog close button has an accessible name', async ({ page }) => {
    await login(page);
    await createCard(page.request, { ...RICH_PROFILE });
    await page.reload();
    const panel = await openCardPanel(page, /د. سارة اختبار/);
    await expect(panel.getByRole('button', { name: 'إغلاق' })).toBeVisible();
    await panel.getByRole('button', { name: 'عرض QR' }).click();
    await expect(page.getByRole('dialog').getByRole('button', { name: 'إغلاق' })).toBeVisible();
    await page.getByRole('dialog').getByRole('button', { name: 'إغلاق' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
  });

  test('public share sheet takes focus, traps Tab, closes on Escape and returns focus', async ({ page }) => {
    await login(page);
    const card = await createCard(page.request, { ...RICH_PROFILE });
    await page.goto(`/c/${card.token}`);
    const share = page.getByRole('button', { name: 'شارك البروفايل' });
    await share.focus();
    await page.keyboard.press('Enter');
    const sheet = page.getByRole('dialog', { name: /شارك البروفايل/ });
    await expect(sheet).toBeVisible();
    expect(await activeInside(page, '.profile-sheet'), 'focus moves into the share sheet').toBe(true);
    for (let i = 0; i < 15; i++) {
      await page.keyboard.press(i % 3 === 2 ? 'Shift+Tab' : 'Tab');
      expect(await activeInside(page, '.profile-sheet'), `key #${i + 1} stays inside the sheet`).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
    await expect(share, 'focus returns to the share button').toBeFocused();
  });

  test('card popup and the QR dialog it opens trap Tab; focus returns to the card row', async ({ page }) => {
    await login(page);
    await createCard(page.request, { ...RICH_PROFILE });
    await page.reload();
    const opener = page.getByRole('row', { name: /د. سارة اختبار/ }).getByRole('button').first();
    await opener.focus();
    await page.keyboard.press('Enter');
    const panel = page.getByRole('dialog', { name: /د. سارة اختبار/ });
    await expect(panel).toBeVisible();
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press('Tab');
      expect(await activeInside(page, '[role="dialog"]'), `Tab #${i + 1} stays inside the card popup`).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(panel).toBeHidden();
    await expect(opener, 'Escape returns focus to the row').toBeFocused();
    await page.keyboard.press('Enter');
    await panel.getByRole('button', { name: 'عرض QR' }).click();
    await expect(page.getByRole('dialog', { name: /د. سارة اختبار/ })).toBeVisible();
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press('Tab');
      expect(await activeInside(page, '[role="dialog"]'), `Tab #${i + 1} stays inside the QR dialog`).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test('public profile language switch works from the keyboard and exposes its state', async ({ page }) => {
    await login(page);
    const card = await createCard(page.request, { ...RICH_PROFILE });
    await page.goto(`/c/${card.token}`);
    const en = page.getByRole('button', { name: 'EN' });
    await en.focus();
    await expectVisibleFocus(en, 'EN language button');
    await page.keyboard.press('Enter');
    await expect(en).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('main.doctor-profile-page')).toHaveAttribute('dir', 'ltr');
  });
});
