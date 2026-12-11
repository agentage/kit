import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// The page-level scans never enter a hover state; these hold the accent rows at AA.
const axe = async (page: Page, include: string) => {
  const r = await new AxeBuilder({ page })
    .include(include)
    .withTags(['wcag2a', 'wcag2aa'])
    .analyze();
  const ratio = (data: unknown) => (data as { contrastRatio?: number } | null)?.contrastRatio;
  // axe leaves some measured text "incomplete" (small, on a hovered box); a ratio under 4.5 still fails.
  const low = r.incomplete
    .filter((v) => v.id === 'color-contrast')
    .map((v) => ({ ...v, nodes: v.nodes.filter((n) => (ratio(n.any[0]?.data) ?? 99) < 4.5) }));
  return [...r.violations, ...low].flatMap((v) =>
    v.nodes.map((n) => `${v.id}: ${n.target.join(' ')} ${ratio(n.any[0]?.data) ?? ''}`.trim())
  );
};

const hovered = async (page: Page, url: string, selector: string) => {
  await page.goto(url);
  const el = page.locator(selector);
  await el.hover();
  await expect(el).toHaveCSS('--color-muted-foreground', /color-mix/);
  return axe(page, selector);
};

test.use({ viewport: { width: 1280, height: 800 } });

test('a hovered nav row with its shortcut: axe 0', async ({ page }) => {
  expect(await hovered(page, '/probe', '[data-shell-area="search"] .row.field')).toEqual([]);
});

// Only a signed-in cloud host has an account button that can hover; the daemon shows plain text.
test('the hovered account row with its muted version: axe 0', async ({ page }) => {
  await page.request.post('/__lab/session/cloud');
  try {
    expect(await hovered(page, '/probe', '[data-region="account"] button.acct')).toEqual([]);
  } finally {
    await page.request.post('/__lab/session/in');
  }
});

test('the hovered bottom header with its error count: axe 0', async ({ page }) => {
  expect(await hovered(page, '/fixture.html', '.bhead')).toEqual([]);
  // The shell sheet defines the root token an app sheet cannot (the utility falls back without it).
  const root = () =>
    getComputedStyle(document.documentElement).getPropertyValue('--color-destructive-on-accent');
  expect(await page.evaluate(root)).toMatch(/color-mix/);
});

test('the selected nav row: axe 0', async ({ page }) => {
  await page.goto('/probe');
  const row = '#nav .row[aria-current="page"]';
  await expect(page.locator(row)).toHaveCount(1);
  await expect(page.locator(row)).toHaveCSS('--color-muted-foreground', /color-mix/);
  expect(await axe(page, row)).toEqual([]);
});

test('the shell sheet colours highlighted code in an app (hljs rules)', async ({ page }) => {
  await page.goto('/probe');
  const selectors = () =>
    [...document.styleSheets].flatMap((s) => {
      const walk = (rules: CSSRuleList): string[] =>
        [...rules].flatMap((r) =>
          r instanceof CSSGroupingRule ? walk(r.cssRules) : [(r as CSSStyleRule).selectorText ?? '']
        );
      return walk(s.cssRules);
    });
  expect((await page.evaluate(selectors)).some((s) => s.includes('.hljs-keyword'))).toBe(true);
});
