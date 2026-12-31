import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const axe = async (page: Page) => {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  return r.violations.map((v) => `${v.id}: ${v.nodes.length}`);
};

for (const width of [1280, 400]) {
  test.describe(`slots at ${width} px`, () => {
    test.use({ viewport: { width, height: 800 } });

    test('the title menu lists the app pages; axe 0 while open', async ({ page }) => {
      await page.goto('/fixture.html');
      const ttl = page.getByRole('button', { name: 'Overview, pages' });
      await ttl.click();
      await expect(ttl).toHaveAttribute('aria-expanded', 'true');
      const items = page.getByRole('menuitem');
      await expect(items).toHaveText(['Overview', 'Last 24 h', 'Last 7 d']);
      expect(await axe(page)).toEqual([]);
      await items.nth(1).click();
      expect(new URL(page.url()).pathname).toBe('/platform/1');
    });

    test('the page title is the only h1, also while the right panel is full', async ({ page }) => {
      await page.goto('/fixture.html?tab=history');
      const h1 = page.getByRole('heading', { level: 1 });
      await expect(h1).toHaveCount(1);
      await expect(h1).toHaveAccessibleName('Overview');
      await page.getByRole('button', { name: 'Expand', exact: true }).click();
      await expect(page.locator('.app.r-full')).toHaveCount(1);
      await expect(h1).toHaveCount(1);
      await expect(h1).toHaveAccessibleName('Overview');
    });

    test('the right panel closes with its Hide button; axe 0 while open', async ({ page }) => {
      await page.goto('/fixture.html?tab=history');
      const panel = page.getByRole('complementary', { name: 'Right panel' });
      await expect(panel).toBeVisible();
      expect(await axe(page)).toEqual([]);
      await panel.getByRole('button', { name: 'Hide right panel' }).click();
      await expect.poll(() => new URL(page.url()).search).toBe('');
    });

    test('with no extension, main says how to install one; axe 0', async ({ page }) => {
      await page.route('**/.well-known/agentage-host.json', (r) =>
        r.fulfill({ json: { host: 'local', extensions: [] } })
      );
      await page.goto('/');
      await expect(page.locator('[data-page="welcome"]')).toContainText('Install your first');
      // No built-in nav row: the left menu comes only from extensions.
      await expect(page.locator('#nav .mid .row:not(.field)')).toHaveCount(0);
      await expect(page.locator('#nav .mid')).not.toContainText('Inbox');
      await expect(page.getByRole('button', { name: 'Show right panel' })).toHaveCount(0);
      expect(await axe(page)).toEqual([]);
    });
  });
}

test.describe('desktop only', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('side shows only with app content; a drag and a reload keep its size', async ({ page }) => {
    await page.goto('/probe');
    await expect(page.locator('[data-region="side"]')).toBeHidden();
    await page.goto('/fixture');
    const side = page.locator('[data-region="side"]');
    await expect(side.getByRole('list', { name: 'Files' })).toContainText('README.md');
    const sep = page.getByRole('separator', { name: 'Resize side pane' });
    await expect(sep).toHaveAttribute('aria-valuenow', '260');
    const box = (await sep.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2, { steps: 6 });
    await page.mouse.up();
    await expect(sep).toHaveAttribute('aria-valuenow', '320');
    await page.reload();
    await expect(sep).toHaveAttribute('aria-valuenow', '320');
    expect(
      await page.evaluate(() => document.documentElement.style.getPropertyValue('--side-w'))
    ).toBe('320px');
  });

  test('the mobile-only avatar is hidden; the Search row opens the command list', async ({
    page,
  }) => {
    await page.goto('/fixture.html');
    await expect(page.getByRole('button', { name: 'Account menu' })).toBeHidden();
    await page.getByRole('button', { name: 'Search' }).click();
    await expect(page.getByRole('dialog', { name: 'Command list' })).toBeVisible();
  });
});
