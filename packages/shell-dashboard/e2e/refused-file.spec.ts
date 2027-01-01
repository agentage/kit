import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const FILES = ['shell.js', 'shell.css', 'vendor/react.js', 'vendor/chunk-*.js'];
const shell = (page: Page) => page.locator('[data-region="account"]');
const failed = (page: Page) => page.locator('[data-page="not-loaded"]');

// Refuses the first `times` requests of the file, as the edge does; `loads` counts the pages.
const refuse = async (page: Page, file: string, times: number) => {
  const seen = { loads: 0 };
  page.on('request', (r) => void (r.isNavigationRequest() && seen.loads++));
  await page.route(`**/shell/${file}`, (r) => r.fulfill({ status: 429 }), { times });
  return seen;
};

for (const file of FILES) {
  test(`${file} refused once: the page tries again by itself`, async ({ page }) => {
    const seen = await refuse(page, file, 1);
    await page.goto('/probe');
    await expect(shell(page)).toBeHidden();
    await expect(shell(page)).toBeVisible();
    await expect(failed(page)).toHaveCount(0);
    expect(seen.loads).toBe(2);
    expect(await page.evaluate(() => sessionStorage.length)).toBe(0);
  });

  test(`${file} always refused: one more try, then a page with a way on`, async ({ page }) => {
    const seen = await refuse(page, file, 1000);
    await page.goto('/probe');
    await expect(failed(page).getByRole('heading')).toHaveText('This page did not load');
    await expect(shell(page)).toBeHidden();
    expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);
    await page.waitForTimeout(3500);
    expect(seen.loads, 'no loop').toBe(2);
    await failed(page).getByRole('button', { name: 'Try again' }).click();
    await expect.poll(() => seen.loads).toBe(3);
    await expect(failed(page)).toBeVisible();
    await page.unrouteAll();
    await failed(page).getByRole('link', { name: 'Go to the start page' }).click();
    await expect(shell(page)).toContainText('Alex Doe');
    await expect(failed(page)).toHaveCount(0);
  });
}

test('a slow file is no fault: no page, no second load', async ({ page }) => {
  let loads = 0;
  page.on('request', (r) => void (r.isNavigationRequest() && loads++));
  await page.route('**/shell/shell.js', async (r) => {
    await new Promise((done) => setTimeout(done, 5000));
    await r.continue();
  });
  await page.goto('/probe', { waitUntil: 'commit' });
  await page.waitForTimeout(4000);
  await expect(failed(page)).toHaveCount(0);
  await expect(shell(page)).toContainText('Alex Doe');
  expect(loads).toBe(1);
});
