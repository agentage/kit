import { expect, test } from '@playwright/test';

for (const width of [1280, 1024, 400]) {
  for (const nav of ['open', 'collapsed']) {
    for (const url of ['/fixture.html', '/fixture.html?aside=1']) {
      test(`no sideways overflow at ${width} px, sidebar ${nav}, ${url}`, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await page.addInitScript(
          (hidden) => localStorage.setItem('ag.navh', hidden),
          nav === 'collapsed' ? '1' : '0'
        );
        await page.goto(url);
        await page.locator('[data-region="nav"]').waitFor({ state: 'attached' });
        const sizes = await page.evaluate(() => ({
          doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          body: document.body.scrollWidth - document.body.clientWidth,
        }));
        expect(sizes).toEqual({ doc: 0, body: 0 });
      });
    }
  }
}
