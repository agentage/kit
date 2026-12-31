import { expect, test, type Page } from '@playwright/test';

// A cloud host signed in reads the user's preferences once; the lab has no such route, so each
// test answers it here.
const lab = (page: Page, op: string) => page.request.post(`/__lab/session/${op}`);
const nav = (page: Page) => page.locator('#nav a.row:not([data-depth])');
const PREFS = '**/api/platform/preferences?limit=200';
const shellDoc = (enabled: Record<string, boolean>) => ({
  success: true,
  data: [
    {
      extensionId: 'shell',
      data: { enabled },
      etag: '"e1"',
      updatedAt: '2026-12-13T10:00:00.000Z',
    },
  ],
});

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1280, height: 800 } });
// The lab rows with the manager of the switches (the marketplace) in place of throws.
test.beforeEach(async ({ page }) => {
  await lab(page, 'cloud');
  await page.route('**/.well-known/agentage-host.json', async (route) => {
    const doc = (await (await route.fetch()).json()) as {
      extensions: { id: string; app?: object }[];
    };
    doc.extensions = doc.extensions.map((x) =>
      x.id === 'throws'
        ? {
            ...x,
            id: 'marketplace',
            app: { ...x.app, title: 'Marketplace', shell: ['extensions'] },
          }
        : x
    );
    await route.fulfill({ json: doc });
  });
});
test.afterEach(async ({ page }) => void (await lab(page, 'in')));

test('a row the user switched off is not in the nav; its URL shows the off state', async ({
  page,
}) => {
  let reads = 0;
  await page.route(
    PREFS,
    (route) => (reads++, route.fulfill({ json: shellDoc({ fixture: false }) }))
  );
  await page.goto('/');
  await expect(page).toHaveURL(/\/probe$/);
  await expect(nav(page)).toHaveText(['Probe', 'Marketplace']);
  await page.goto('/fixture');
  await expect(page.locator('[data-page="switched-off"]')).toContainText('Fixture is off for you');
  await expect(
    page
      .locator('[data-page="switched-off"]')
      .getByRole('link', { name: 'Turn it on in Marketplace' })
  ).toHaveAttribute('href', '/marketplace');
  await expect(page.locator('[data-app="fixture"]')).toHaveCount(0);
  await page.screenshot({ path: 'shots/preferences-off.png' });
  expect(reads).toBe(2);
});

test('no preferences route (404): every row shows, no error card', async ({ page }) => {
  await page.route(PREFS, (route) =>
    route.fulfill({ status: 404, json: { success: false, error: { code: 'NOT_FOUND' } } })
  );
  await page.goto('/fixture');
  await expect(nav(page)).toHaveText(['Probe', 'Fixture', 'Marketplace']);
  await expect(page.locator('[data-app="fixture"]')).toBeVisible();
  await expect(page.locator('[role="alert"]')).toHaveCount(0);
});
