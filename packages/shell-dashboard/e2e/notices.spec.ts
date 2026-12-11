import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const SHOTS = new URL('../shots/', import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });
const main = (page: Page) => page.locator('[data-region="main"]');
const axe = async (page: Page) => {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  return r.violations.map((v) => `${v.id}: ${v.nodes.length}`);
};

for (const width of [1280, 400]) {
  test.describe(`notices at ${width} px`, () => {
    test.use({ viewport: { width, height: 800 } });

    test('one toast per kind, axe 0; they leave after 5 s and no inbox keeps them', async ({
      page,
    }) => {
      await page.goto('/probe');
      for (const name of ['Notify', 'Say ok', 'Say error'])
        await main(page).getByRole('button', { name, exact: true }).click();
      const toasts = page.locator('[data-slot="toast"]');
      await expect(toasts).toHaveCount(3);
      await page.screenshot({ path: `${SHOTS}toasts-${width}.png` });
      expect(await axe(page)).toEqual([]);
      await expect(toasts).toHaveCount(0, { timeout: 7000 });
      await expect(page.getByRole('button', { name: 'Inbox' })).toHaveCount(0);
    });

    test('the title page menu of the open app, axe 0 while open', async ({ page }) => {
      await page.goto('/probe');
      const ttl = page.getByRole('button', { name: 'Probe, pages' });
      await ttl.click();
      await expect(page.getByRole('menuitem')).toHaveText(['Probe', 'Runs']);
      expect(await axe(page)).toEqual([]);
      await page.getByRole('menuitem', { name: 'Runs' }).click();
      await expect(page).toHaveURL(/\/probe\/runs$/);
      await expect(page.locator('[data-region="bottom"] .bhead')).toContainText('Probe log');
    });
  });
}

test('the open app with two pages lists them under its row; the nav region shows; axe 0', async ({
  page,
}) => {
  await page.goto('/probe/runs');
  const nav = page.locator('#nav');
  const row = nav.getByRole('link', { name: 'Probe', exact: true }).first();
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  await expect(nav.getByRole('link', { name: 'Runs' })).toHaveAttribute('aria-current', 'page');
  expect(await axe(page)).toEqual([]);
  await row.press('ArrowLeft');
  await expect(nav.getByRole('link', { name: 'Runs' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Fixture' }).click();
  await expect(page.locator('[data-region="nav"]')).toBeEmpty();
});

test.describe('CLS with the app bars', () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  // The page rows under the app row and the right panel button appear when the app registers; no other box may move.
  const cls = (page: Page) =>
    page.evaluate(
      () =>
        new Promise<number>((done) => {
          type Shift = PerformanceEntry & { value: number; sources: { node: Node | null }[] };
          const own = (n: Node | null) =>
            !!(n instanceof Element ? n : n?.parentElement)?.closest('#nav, .tools');
          let sum = 0;
          new PerformanceObserver((list) => {
            for (const e of list.getEntries() as Shift[])
              if (!e.sources.every((s) => own(s.node))) sum += e.value;
          }).observe({ type: 'layout-shift', buffered: true });
          setTimeout(() => done(sum), 800);
        })
    );

  for (const open of [false, true])
    test(`a cold /probe fills the title menu and bottom bar with CLS 0 (bottom ${open ? 'open' : 'closed'})`, async ({
      page,
    }) => {
      await page.addInitScript(
        (o) => localStorage.setItem('ag.bot.open.probe', o ? '1' : '0'),
        open
      );
      await page.goto('/probe');
      await expect(page.locator('[data-region="bottom"] .bhead')).toContainText('Probe log');
      await expect(page.getByRole('button', { name: 'Probe, pages' })).toBeVisible();
      expect(await cls(page)).toBe(0);
    });
});
