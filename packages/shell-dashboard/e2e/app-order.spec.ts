import { expect, test, type Page } from '@playwright/test';

const lab = (page: Page, op: string) => page.request.post(`/__lab/session/${op}`);
const apps = (page: Page) => page.locator('[data-shell-area="apps"] a.row:not([data-depth])');
const grip = (page: Page, title: string) => page.getByRole('button', { name: `Move ${title}` });
const more = (page: Page) => page.getByRole('button', { name: 'Apps options' });
const reset = (page: Page) => page.getByRole('menuitem', { name: 'Reset order' });
const head = (page: Page) => page.locator('[data-shell-area="apps"] .ghead');
const shade = (page: Page) => page.locator('[data-shell-area="apps"] .gmore');
const title = (page: Page) => page.locator('[data-shell-area="apps"] .gtitle');

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1280, height: 800 } });
test.afterEach(async ({ page }) => void (await lab(page, 'in')));

test('Alt+ArrowDown on the grip moves a row; the order stays after a reload; Reset', async ({
  page,
}) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/probe$/);
  await expect(apps(page)).toHaveText(['Probe', 'Fixture', 'Throws']);
  await head(page).hover();
  await expect(more(page)).toHaveCount(0);
  await apps(page).first().hover();
  await expect(grip(page, 'Probe')).toBeVisible();
  await grip(page, 'Probe').focus();
  await page.keyboard.press('Alt+ArrowDown');
  await expect(apps(page)).toHaveText(['Fixture', 'Probe', 'Throws']);
  await expect(page.getByText('Probe moved to position 2 of 3')).toBeAttached();
  await expect(grip(page, 'Probe')).toBeFocused();
  await page.goto('/');
  await expect(page).toHaveURL(/\/fixture$/);
  await expect(apps(page)).toHaveText(['Fixture', 'Probe', 'Throws']);
  await page.mouse.move(600, 400);
  await expect(shade(page)).toHaveCSS('opacity', '0');
  await head(page).hover();
  await expect(shade(page)).toHaveCSS('opacity', '1');
  await page.mouse.move(600, 400);
  await title(page).focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(title(page)).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(more(page)).toBeFocused();
  await expect(shade(page)).toHaveCSS('opacity', '1');
  await page.keyboard.press('Space');
  await expect(reset(page)).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(reset(page)).toBeHidden();
  await expect(more(page)).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(reset(page)).toBeVisible();
  await page.screenshot({ path: 'shots/app-order-menu.png', animations: 'disabled' });
  await reset(page).click();
  await expect(apps(page)).toHaveText(['Probe', 'Fixture', 'Throws']);
  await expect(title(page)).toBeFocused();
  await expect(more(page)).toHaveCount(0);
});

test('a pointer drag shows a straight 2 px line and drops the row there', async ({ page }) => {
  await page.goto('/probe');
  await expect(apps(page)).toHaveText(['Probe', 'Fixture', 'Throws']);
  const from = (await apps(page).nth(0).boundingBox())!;
  const to = (await apps(page).nth(2).boundingBox())!;
  await page.mouse.move(from.x + 40, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, to.y + 4, { steps: 8 });
  const line = page.locator('.dropline');
  await expect(line).toBeVisible();
  await expect(line).toHaveCSS('height', '2px');
  await expect(line).toHaveCSS('border-radius', '0px');
  await expect(page.locator('[data-slot="drag-ghost"]')).toBeAttached();
  await page.screenshot({ path: 'shots/app-order-drag.png' });
  await page.mouse.up();
  await expect(apps(page)).toHaveText(['Fixture', 'Probe', 'Throws']);
  await expect(page).toHaveURL(/\/probe$/);
});

test('on a cloud host the order goes to the shell document, other keys kept', async ({ page }) => {
  await lab(page, 'cloud');
  const shell = { extensionId: 'shell', data: { enabled: { x: false } }, etag: '"e1"' };
  await page.route('**/api/platform/preferences?limit=200', (route) =>
    route.fulfill({ json: { success: true, data: [shell] } })
  );
  const puts: unknown[] = [];
  await page.route('**/api/platform/preferences/shell', async (route) => {
    const body = route.request().postDataJSON() as { data: object };
    puts.push(body.data);
    await route.fulfill({ json: { success: true, data: { ...shell, data: body.data } } });
  });
  await page.goto('/probe');
  await grip(page, 'Throws').focus();
  await page.keyboard.press('Alt+ArrowUp');
  await expect(apps(page)).toHaveText(['Probe', 'Throws', 'Fixture']);
  await expect
    .poll(() => puts)
    .toEqual([{ enabled: { x: false }, order: { local: ['probe', 'throws', 'fixture'] } }]);
});
