import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';

const SHOTS = new URL('../shots/', import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });

test.use({ viewport: { width: 390, height: 800 } });

const openDrawer = async (page: Page, path = '/probe') => {
  await page.goto(path);
  await page.getByRole('button', { name: 'Open navigation' }).click();
  await expect(page.locator('body.drawer')).toHaveCount(1);
  await expect(page.locator('#nav')).toBeInViewport({ ratio: 1 });
};

// The element a real pointer would hit at the center of `selector`.
const hitsItself = (page: Page, selector: string) =>
  page.evaluate((sel) => {
    const out: string[] = [];
    for (const el of document.querySelectorAll(sel)) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || getComputedStyle(el).visibility === 'hidden') continue;
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      if (hit !== el && !el.contains(hit))
        out.push(`${el.getAttribute('aria-label') ?? el.textContent} -> ${hit?.className}`);
    }
    return out;
  }, selector);

test('the open drawer is not covered by its scrim: every control gets its own pointer', async ({
  page,
}) => {
  await openDrawer(page);
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}drawer-open-390.png` });
  expect(await page.locator('#nav a, #nav button, #nav input').count()).toBeGreaterThan(8);
  expect(await hitsItself(page, '#nav a, #nav button, #nav input')).toEqual([]);
});

test('a real click on a child row opens the page and closes the drawer', async ({ page }) => {
  await openDrawer(page);
  await page.locator('#nav').getByRole('link', { name: 'Runs' }).click();
  await expect(page).toHaveURL(/\/probe\/runs$/);
  await expect(page.locator('body.drawer')).toHaveCount(0);
  await expect(page.locator('#nav')).not.toBeInViewport();
});

test('a real click on an app row opens the app and closes the drawer', async ({ page }) => {
  await openDrawer(page);
  await page.locator('#nav').getByRole('link', { name: 'Fixture' }).click();
  await expect(page).toHaveURL(/\/fixture$/);
  await expect(page.locator('body.drawer')).toHaveCount(0);
});

test('a click on the scrim, outside the drawer, closes it', async ({ page }) => {
  await openDrawer(page);
  await page.mouse.click(380, 400);
  await expect(page.locator('body.drawer')).toHaveCount(0);
});

test('the open right panel gets its own pointer on a phone', async ({ page }) => {
  await page.goto('/probe?tab=details');
  await expect(page.locator('#aside .rtyped')).toBeVisible();
  await expect(page.locator('#aside')).toBeInViewport({ ratio: 1 });
  expect(await hitsItself(page, '#aside button, #aside [role="tab"]')).toEqual([]);
  await page.screenshot({ path: `${SHOTS}right-panel-390.png` });
});

// label-content-name-mismatch (WCAG 2.5.3) is experimental: the wcag253 tag turns it on.
const axe = (page: Page) =>
  new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag253'])
    .analyze();

for (const open of [false, true])
  test(`axe WCAG A and AA, with the name rule: 0 at 390 px, drawer ${open ? 'open' : 'closed'}`, async ({
    page,
  }) => {
    await page.goto('/probe');
    if (open) await openDrawer(page);
    else await expect(page.locator('[data-region="mobile-header"]')).toBeVisible();
    const r = await axe(page);
    expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.html.slice(0, 80))}`)).toEqual(
      []
    );
  });
