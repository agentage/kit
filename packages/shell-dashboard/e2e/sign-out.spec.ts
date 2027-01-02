import { expect, test, type Page } from '@playwright/test';

// A host that names signOut has Sign out in the account menu; with none the account is plain text.
const account = (page: Page) => page.locator('[data-region="account"]');
const lab = (page: Page, op: string) => page.request.post(`/__lab/session/${op}`);
const signOut = (page: Page) => page.getByRole('menuitem', { name: 'Sign out' });

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1280, height: 800 } });
test.afterEach(async ({ page }) => void (await lab(page, 'in')));

test('a cloud host: Sign out ends the session, the sign-in page shows, no reload', async ({
  page,
}) => {
  await lab(page, 'cloud');
  await page.goto('/');
  await expect(account(page)).toContainText('Alex Doe');
  await page.evaluate(() => Object.assign(window, { samePage: true }));
  await expect(account(page)).not.toContainText('shell ');
  await account(page).getByRole('button', { name: 'Account menu' }).click();
  await expect(page.locator('[data-shell-version]')).toHaveText(/^shell \d+\.\d+\.\d+/);
  const post = page.waitForRequest((r) => r.url().endsWith('/shell/sign-out'));
  await signOut(page).click();
  expect((await post).method()).toBe('POST');
  await expect(page.locator('[data-page="sign-in"] a[data-sign-in]')).toBeVisible();
  for (const own of ['Alex Doe', 'lab@example.test'])
    await expect(page.getByText(own)).toHaveCount(0);
  expect(await page.evaluate(() => 'samePage' in window), 'no page reload').toBe(true);
});

test('the local daemon (no signOut) shows the account as text, with no menu', async ({ page }) => {
  await page.goto('/');
  await expect(account(page)).toContainText('Alex Doe');
  await expect(account(page).getByRole('button', { name: 'Account menu' })).toHaveCount(0);
  await expect(account(page).locator('[data-shell-version]')).toHaveAttribute('title', /^shell \d/);
  await expect(signOut(page)).toHaveCount(0);
});
