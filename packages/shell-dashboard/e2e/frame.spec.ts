import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
const WIDTHS = [1280, 400];

for (const width of WIDTHS) {
  test.describe(`at ${width} px`, () => {
    test.use({ viewport: { width, height: 800 } });

    for (const url of ['/', '/fixture.html']) {
      test(`axe WCAG A and AA: 0 violations on ${url}`, async ({ page }) => {
        await page.goto(url);
        await page.locator('#nav').waitFor();
        const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
        expect(r.violations.map((v) => `${v.id}: ${v.nodes.length}`)).toEqual([]);
      });
    }
  });
}

test('the library rem scale has its documented sizes in the frame', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/fixture.html');
  await page.locator('#nav').waitFor();
  await expect(page.locator('html')).toHaveCSS('font-size', '16px');
  await expect(page.locator('body')).toHaveCSS('font-size', '14px');
  await expect(page.locator('.chead')).toHaveCSS('height', '36px');
  const button = page.locator('.chead [data-slot="icon-button"]').first();
  await expect(button).toHaveCSS('height', '28px');
});
