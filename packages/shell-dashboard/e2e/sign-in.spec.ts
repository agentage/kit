import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

// Signed out, the sign-in page takes the window in place of the frame.
const signIn = (page: Page) => page.locator('[data-page="sign-in"]');
const link = (page: Page) => signIn(page).locator('a[data-sign-in]');
const lab = (page: Page, op: string) => page.request.post(`/__lab/session/${op}`);
const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'];
const axe = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(WCAG).analyze()).violations.map((v) => v.id);

const AUTH = 'https://auth.example.test';
const PROVIDERS = ['github', 'google', 'microsoft'].map((id) => ({
  id,
  href: `${AUTH}/sign-in/social?provider=${id}`,
}));
// A cloud host as the router gives it: the lab document has no Memory and is local.
const cloudHost = async (page: Page, session: object = {}, withMemory = true) => {
  const memory = { id: 'memory', version: '1.0.0', app: { title: 'Memory', entry: '/m.js' } };
  await page.route('**/.well-known/agentage-host.json', (r) =>
    r.fulfill({ json: { host: 'platform', extensions: withMemory ? [memory] : [] } })
  );
  const json = { user: null, host: { kind: 'cloud' }, signIn: `${AUTH}/sign-in`, ...session };
  await page.route('**/shell/session', (r) => r.fulfill({ json }));
};

test.describe.configure({ mode: 'serial' });
test.use({ viewport: { width: 1280, height: 800 } });
test.afterEach(async ({ page }) => void (await lab(page, 'in')));

test('a sign-out elsewhere replaces the frame with the sign-in page', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-region="account"]')).toContainText('Alex Doe');
  await lab(page, 'out');
  await expect(link(page)).toHaveAttribute('href', '/__sign-in?next=%2F');
  await expect(page.locator('[data-region="account"]')).toHaveCount(0);
  await expect(page.getByText('Alex Doe')).toHaveCount(0);
  expect(await axe(page)).toEqual([]);
});

for (const width of [1280, 390]) {
  test(`${width}: a cloud host with providers`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await cloudHost(page, { providers: PROVIDERS });
    await page.goto('/');
    for (const { id, href } of PROVIDERS)
      await expect(signIn(page).getByRole('link', { name: `with ${id}` })).toHaveAttribute(
        'href',
        href
      );
    await expect(link(page)).toHaveText('Continue with email');
    await expect(page.locator('.so-picture')).toBeVisible({ visible: width >= 900 });
    const wide = await page.locator('.so').evaluate((e) => e.scrollWidth > e.clientWidth);
    expect(wide, 'no sideways scroll').toBe(false);
    expect(await axe(page)).toEqual([]);
  });
}

for (const withMemory of [true, false]) {
  const name = withMemory ? 'with' : 'without';
  const open = async (page: Page, width: number, height: number) => {
    await page.setViewportSize({ width, height });
    await cloudHost(page, { providers: PROVIDERS }, withMemory);
    await page.goto('/');
    await expect(link(page)).toBeVisible();
    return (await signIn(page).locator('main').boundingBox())!;
  };

  test(`1440, ${name} Memory: the form is in the right half`, async ({ page }) => {
    const form = await open(page, 1440, 900);
    expect(form.x).toBeGreaterThan(720);
    expect(Math.abs(form.x + form.width / 2 - 1080), 'centred in the half').toBeLessThanOrEqual(1);
  });

  test(`390, ${name} Memory: the form is centred, no sideways scroll`, async ({ page }) => {
    const form = await open(page, 390, 844);
    expect(Math.abs(form.x + form.width / 2 - 195)).toBeLessThanOrEqual(1);
    const wide = await page
      .locator('html, .so')
      .evaluateAll((all) => all.some((e) => e.scrollWidth > e.clientWidth));
    expect(wide).toBe(false);
  });
}

test('a short window scrolls to the end of the page', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 420 });
  await cloudHost(page, { providers: PROVIDERS });
  await page.goto('/');
  await page.getByRole('link', { name: 'Documentation' }).scrollIntoViewIfNeeded();
  await expect(page.getByRole('link', { name: 'Documentation' })).toBeInViewport();
});

test('a late host document does not move the page', async ({ page }) => {
  await cloudHost(page);
  let send = () => {};
  const held = new Promise<void>((done) => (send = done));
  await page.route('**/.well-known/agentage-host.json', async (r) => (await held, r.fallback()));
  await page.goto('/');
  await expect(link(page)).toHaveText('Continue');
  const document = page.waitForResponse('**/.well-known/agentage-host.json');
  send();
  await document;
  await expect(signIn(page).locator('.htitle')).toHaveText('Platform');
  await expect(page.locator('.so-picture')).toHaveCount(0);
});

test('the size of the page does not follow the root font', async ({ page }) => {
  await cloudHost(page, { providers: PROVIDERS });
  await page.goto('/');
  const boxes = () =>
    page.locator('.so :is(h1, .sp-btn, .so-head, .so-foot)').evaluateAll((all) =>
      all.map((e) => {
        const { x, y, width, height } = e.getBoundingClientRect();
        return [x, y, width, height].map(Math.round);
      })
    );
  await expect(link(page)).toBeVisible();
  const before = await boxes();
  await page.evaluate(() => document.documentElement.style.setProperty('font-size', '20px'));
  expect(await boxes()).toEqual(before);
});

test('the daemon in a browser: the command, no link; an older daemon keeps the hint', async ({
  page,
}) => {
  await lab(page, 'local');
  await page.goto('/');
  await expect(signIn(page)).toContainText('agentage setup');
  await expect(link(page)).toHaveCount(0);
  await lab(page, 'in');
  await expect(page.locator('[data-region="account"]')).toContainText('Alex Doe');
  await lab(page, 'bare');
  await expect(signIn(page).getByRole('alert')).toContainText('agentage setup');
  await expect(link(page)).toHaveCount(0);
});

for (const width of [1280, 700]) {
  test(`${width}: the desktop window keeps the room of its buttons`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await lab(page, 'local');
    // A desktop that refuses the popup window: the settings show in the page.
    await page.addInitScript(() => void (window.open = () => null));
    await page.goto('/?desktop=1');
    await expect(link(page)).toHaveAttribute('href', '/shell/sign-in');
    const top = width < 760 ? 41 : 0;
    const under = await page.locator('button, a, h1').evaluateAll(
      (all, y) =>
        all
          .map((e) => ({ text: e.textContent, r: e.getBoundingClientRect() }))
          .filter(({ r }) => r.width > 1 && r.right > innerWidth - 110)
          .filter(({ r }) => r.top < y + 40 && r.bottom > y)
          .map(({ text }) => text),
      top
    );
    expect(under).toEqual([]);
    await signIn(page).getByRole('button', { name: 'Settings' }).click();
    await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
    await page.keyboard.press('Escape');
    await signIn(page).getByRole('button', { name: 'Help' }).click();
    await expect(page.getByRole('menuitem').first()).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    expect(await axe(page)).toEqual([]);
  });
}

for (const [version, known] of [
  ['0.2.2', false],
  ['0.2.3', true],
] as const)
  test(`desktop ${version}: the waiting page, and the way out of it`, async ({ browser, page }) => {
    await lab(page, 'local');
    const context = await browser.newContext({ userAgent: `x agentage-desktop/${version}` });
    const win = await context.newPage();
    // The desktop catches the path and loads nothing, as a 204 does.
    const caught: string[] = [];
    await win.route('**/shell/sign-in*', (r) => {
      caught.push(new URL(r.request().url()).search);
      return r.fulfill({ status: 204 });
    });
    await win.goto('/');
    await link(win).click();
    await expect(signIn(win).getByRole('status')).toHaveText('Waiting for your sign-in');
    await expect(win.locator('#main')).toBeFocused();
    expect(await axe(win)).toEqual([]);
    const again = signIn(win).getByRole('link', { name: 'Open it again' });
    await expect(again).toHaveCount(known ? 1 : 0);
    if (known) {
      const box = await again.boundingBox();
      await again.click();
      await expect(again).toHaveAttribute('aria-disabled', 'true');
      expect(await again.boundingBox(), 'no layout shift').toEqual(box);
      await again.click({ force: true });
      await expect(again).toHaveAttribute('aria-disabled', 'false');
      await signIn(win).getByRole('link', { name: 'Cancel' }).click();
    } else await signIn(win).getByRole('button', { name: 'Back' }).click();
    await expect(link(win)).toBeVisible();
    expect(caught).toEqual(known ? ['', '?do=again', '?do=cancel'] : ['']);
    await link(win).click();
    await expect(signIn(win).getByRole('status')).toBeVisible();
    await lab(page, 'in');
    await expect(win.locator('[data-region="account"]')).toContainText('Alex Doe');
    await context.close();
  });

test('the desktop on a cloud host: Sign in in the window, no provider link', async ({ page }) => {
  await cloudHost(page, { providers: PROVIDERS });
  await page.goto('/?desktop=1');
  await expect(link(page)).toHaveText('Sign in');
  await expect(signIn(page).getByRole('link', { name: 'Continue with' })).toHaveCount(0);
  await expect(
    signIn(page).getByRole('button', { name: 'Use Local in this window' })
  ).toBeVisible();
});

for (const width of [1280, 390])
  test(`${width}: desktop 0.3.0 on a cloud host: the browser run and each end`, async ({
    browser,
  }) => {
    const userAgent = 'x agentage-desktop/0.3.0';
    const context = await browser.newContext({ userAgent, viewport: { width, height: 800 } });
    const win = await context.newPage();
    await cloudHost(win, { providers: PROVIDERS });
    const caught: string[] = [];
    await win.route('**/shell/sign-in*', (r) => {
      caught.push(new URL(r.request().url()).search);
      return r.fulfill({ status: 204 });
    });
    for (const [end, text] of [
      ['ended', 'did not finish'],
      ['failed', 'did not work'],
      ['cancelled', 'You cancelled'],
    ] as const) {
      await win.goto(`/?${end}#sign-in=${end}`);
      const role = end === 'cancelled' ? 'status' : 'alert';
      await expect(signIn(win).getByRole(role)).toContainText(text);
      await expect(link(win)).toBeVisible();
      await expect(signIn(win).getByRole('link', { name: 'email and password' })).toHaveCount(
        role === 'alert' ? 1 : 0
      );
      expect(await axe(win)).toEqual([]);
    }
    await link(win).click();
    await expect(signIn(win).getByRole('status')).toHaveText('Waiting for your sign-in');
    await expect(win.locator('#main')).toBeFocused();
    expect(await axe(win)).toEqual([]);
    const again = signIn(win).getByRole('link', { name: 'Open it again' });
    const box = await again.boundingBox();
    await again.click();
    await expect(again).toHaveAttribute('aria-disabled', 'true');
    expect(await again.boundingBox(), 'no layout shift').toEqual(box);
    await signIn(win).getByRole('link', { name: 'Cancel' }).click();
    await expect(link(win)).toHaveText('Sign in with your browser');
    await expect(win.locator('#main')).toBeFocused();
    expect(caught).toEqual(['', '?do=again', '?do=cancel']);
    await context.close();
  });

test('a signIn that is not https or a same-origin path gives no link', async ({ page }) => {
  await lab(page, 'hostile');
  await page.goto('/');
  await expect(signIn(page).getByRole('alert')).toContainText('sent no sign-in link');
  await expect(link(page)).toHaveCount(0);
});

test('a host document that never comes: the page offers Try again', async ({ page }) => {
  await page.route('**/.well-known/agentage-host.json', (r) => r.fulfill({ status: 503 }));
  await page.goto('/');
  const stuck = page.locator('[data-page="no-answer"]');
  await expect(stuck).toBeVisible({ timeout: 12_000 });
  expect(await axe(page)).toEqual([]);
  await page.unroute('**/.well-known/agentage-host.json');
  await stuck.getByRole('button', { name: 'Try again' }).click();
  await expect(page.locator('[data-app]').first()).toBeVisible();
});

test('a session read that fails: an alert and Try again', async ({ page }) => {
  let down = true;
  await page.route('**/shell/session', (r) => (down ? r.fulfill({ status: 503 }) : r.continue()));
  await page.goto('/');
  await expect(signIn(page).getByRole('alert')).toContainText('sent no session');
  const again = await signIn(page).getByRole('button', { name: 'Try again' }).elementHandle();
  down = false;
  // At once: the page reads the session again by itself too, and then the button is gone.
  await again!.evaluate((button: HTMLElement) => button.click());
  await expect(page.locator('[data-region="account"]')).toContainText('Alex Doe');
});
