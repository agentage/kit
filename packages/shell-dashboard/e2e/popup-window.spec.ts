import { expect, test, type Page } from '@playwright/test';

const inPage = (page: Page) => page.getByRole('dialog', { name: 'Settings' });
const settingsButton = (page: Page) =>
  page.locator('#nav').getByRole('button', { name: 'Settings', exact: true });
const rows = (popup: Page) => popup.locator('.snav nav button.row');
const zoom = (page: Page) => page.evaluate(() => document.documentElement.style.zoom);

const watch = (page: Page) => {
  const errors: string[] = [];
  page.context().on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.context().on('weberror', (e) => errors.push(e.error().message));
  return errors;
};
const open = async (page: Page) => {
  const [popup] = await Promise.all([
    page.context().waitForEvent('page'),
    settingsButton(page).click(),
  ]);
  await expect(rows(popup)).toHaveText(['Appearance', 'Keyboard shortcuts', 'Hosts']);
  return popup;
};

test('the desktop opens the settings in a window that follows the page', async ({ page }) => {
  const errors = watch(page);
  await page.goto('/probe?desktop=1');
  const popup = await open(page);
  const violations = await popup.evaluateHandle(() => {
    const list: string[] = [];
    document.addEventListener('securitypolicyviolation', (e) => list.push(e.effectiveDirective));
    return list;
  });
  await expect(popup).toHaveTitle('Settings');
  await expect(inPage(page)).toHaveCount(0);
  await expect(page.locator('[inert]')).toHaveCount(0);
  await expect(popup.locator('.sgrid')).toHaveCSS('display', 'grid');
  await expect(popup.locator('html')).not.toHaveClass(/desktop/);
  await expect(popup.locator('.dlg-window')).toHaveCSS('border-top-width', '0px');

  await popup.getByRole('radio', { name: '125%' }).click();
  await expect.poll(() => zoom(popup)).toBe('1.25');
  expect(await zoom(page)).toBe('1.25');
  const fills = () =>
    popup.evaluate(() => {
      const r = document.querySelector('.sgrid')!.getBoundingClientRect();
      return [Math.round(r.width - innerWidth), Math.round(r.height - innerHeight)];
    });
  await expect.poll(fills).toEqual([0, 0]);

  await popup.getByLabel('Search settings').pressSequentially('key');
  await expect(rows(popup)).toHaveText(['Keyboard shortcuts']);
  await popup.screenshot({ path: 'shots/popup-window.png' });
  expect(await violations.jsonValue()).toEqual([]);
  expect(errors).toEqual([]);
});

test('each side closes the window, and Settings opens it again', async ({ page }) => {
  await page.goto('/probe?desktop=1');
  const first = await open(page);
  const gone = first.waitForEvent('close');
  await first.close({ runBeforeUnload: true });
  await gone;
  const second = await open(page);
  const closed = second.waitForEvent('close');
  // The page is gone before the key goes up.
  await second.keyboard.press('Escape').catch(() => undefined);
  await closed;
  await expect(settingsButton(page)).toBeFocused();
  const third = await open(page);
  const replaced = third.waitForEvent('close');
  await page.keyboard.press('Control+k');
  await replaced;
  await expect(page.getByRole('dialog')).toHaveCount(1);
  await page.keyboard.press('Escape');
  const last = await open(page);
  const left = last.waitForEvent('close');
  await page.goto('/fixture?desktop=1');
  await left;
});

test('a refused window and a browser show the dialog in the page', async ({ page }) => {
  await page.goto('/probe');
  await settingsButton(page).click();
  await expect(inPage(page)).toBeVisible();
  await page.addInitScript(() => void (window.open = () => null));
  await page.goto('/probe?desktop=1');
  await settingsButton(page).click();
  await expect(inPage(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(inPage(page)).toHaveCount(0);
  await expect(settingsButton(page)).toBeFocused();
  expect(page.context().pages()).toHaveLength(1);
});

test.describe('with no title bar', () => {
  test.use({ userAgent: 'x agentage-desktop/0.3.4 agentage-popup/overlay' });

  test('the popup has the head of the dialog, with room for the window controls', async ({
    page,
  }) => {
    const errors = watch(page);
    await page.goto('/probe');
    const popup = await open(page);
    const head = popup.locator('.dlg-head');
    await expect(head.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await expect(head.getByRole('button')).toHaveCount(0);
    await popup.getByRole('radio', { name: '125%' }).click();
    await expect.poll(() => zoom(popup)).toBe('1.25');
    const box = await popup.locator('.desk-reserve').boundingBox();
    const width = await popup.evaluate(() => innerWidth);
    expect(box).toEqual({ x: width - 110, y: 0, width: 110, height: 40 });
    const edge = await popup.evaluate(() => {
      const panel = document.querySelector('.dlg-window')!;
      const { borderStyle, borderRadius, borderColor } = getComputedStyle(panel);
      const line = getComputedStyle(document.querySelector('.dlg-head')!).borderBottomColor;
      const { x, y, width, height } = panel.getBoundingClientRect();
      const { scrollWidth, scrollHeight } = document.documentElement;
      return {
        look: [borderStyle, borderRadius, borderColor === line],
        box: [x, y, Math.round(width - innerWidth), Math.round(height - innerHeight)],
        scrolls: scrollWidth > innerWidth || scrollHeight > innerHeight,
      };
    });
    expect(edge).toEqual({ look: ['solid', '0px', true], box: [0, 0, 0, 0], scrolls: false });
    const region = (css: string) =>
      popup
        .locator(css)
        .first()
        .evaluate((el) => getComputedStyle(el).getPropertyValue('-webkit-app-region'));
    expect(await region('.dlg-head')).toBe('drag');
    expect(await region('.desk-reserve')).toBe('no-drag');
    expect(await region('.dlg-body button')).toBe('no-drag');
    await popup.screenshot({ path: 'shots/popup-head.png' });
    expect(errors).toEqual([]);
  });
});
