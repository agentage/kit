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
