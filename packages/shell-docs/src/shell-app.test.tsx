// @vitest-environment jsdom
import { Region, useAppShell } from '@agentage/app';
import { createView, type Discovery, type Session } from '@agentage/shell-core';
import { fakeHost } from '@agentage/shell-core/test-support';
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShellApp } from './shell-app.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const USER = { id: 'u1', email: 'lab@example.test' };
const SIGNED_IN: Session = { user: USER, host: { kind: 'local' } };
const SIGNED_OUT: Session = { user: null, host: { kind: 'local' }, signIn: '/shell/sign-in' };
const row = (id: string, order: number) => ({
  id,
  version: '0.1.0',
  app: {
    title: id.toUpperCase(),
    order,
    entry: `/app/${id}/app-1.js`,
    css: `/app/${id}/app-1.css`,
  },
});
const doc = (...ids: string[]): Discovery => ({
  host: 'local',
  extensions: ids.map((id, i) => row(id, i + 1)),
});

const GROUPS = [
  {
    title: 'Guides',
    items: [
      { title: 'Overview', path: '' },
      { title: 'Start', path: 'guide/start' },
    ],
  },
  { title: 'API', items: [{ title: 'Routes', path: 'api/routes' }] },
];

// The manifest nav of row a: two groups (agentage.app.nav).
const navDoc = (nav: unknown[] = GROUPS, primary?: string): Discovery => {
  const d = { ...doc('a'), primary };
  d.extensions[0]!.app!.nav = nav as never;
  return d;
};

const AppA = () => {
  const { setPages, setActions, navigate } = useAppShell();
  useEffect(() => {
    setPages([
      { title: 'Guides', path: '' },
      { title: 'API', path: 'api' },
    ]);
    setActions([
      { label: 'Edit page', icon: <i />, pinned: true, onSelect: () => undefined },
      { label: 'Wrap', icon: <i />, pinned: true, pressed: true, onSelect: () => undefined },
      { label: 'Copy link', onSelect: () => undefined },
    ]);
  });
  return (
    <div>
      <h1>App A</h1>
      <Region name="side">
        <p>side controls</p>
      </Region>
      <Region name="lead">
        <span>lead text</span>
      </Region>
      <Region name="nav">
        <button onClick={() => navigate('guide/start')}>Getting started</button>
      </Region>
    </div>
  );
};

const AppH = () => {
  const { setActions } = useAppShell();
  useEffect(() => {
    setActions([{ label: 'GitHub', icon: <i />, href: 'https://example.test/repo', pinned: true }]);
  });
  return (
    <div>
      <section id="one">
        <h2>One</h2>
      </section>
      <h3 id="two">Two</h3>
      <h2>No id</h2>
    </div>
  );
};

const AppB = () => {
  const { notify } = useAppShell();
  useEffect(() => notify({ text: 'saved b', kind: 'error' }), [notify]);
  return <h1>App B</h1>;
};

let root: Root | null = null;
const flush = () => act(async () => new Promise((done) => setTimeout(done, 0)));
const start = async (
  path: string,
  d: Discovery,
  session: Session = SIGNED_IN,
  apps: Record<string, unknown> = { '/app/a/app-1.js': AppA, '/app/b/app-1.js': AppB }
) => {
  history.replaceState(null, '', path);
  const host = fakeHost(structuredClone(d), session);
  for (const [url, mod] of Object.entries(apps)) host.modules.set(url, mod);
  const div = document.body.appendChild(document.createElement('div'));
  root = createRoot(div);
  await act(async () => root?.render(<ShellApp deps={host.deps} view={createView('web')} />));
  await flush();
  await flush();
  return host;
};
const region = (name: string) => document.querySelector(`[data-region="${name}"]`);
const links = () =>
  [...document.querySelectorAll('.docs-top [aria-label="Sections"] a')] as HTMLAnchorElement[];
const current = () => document.querySelector('[aria-current="page"]')?.textContent;
const clickEl = (el: Element | null | undefined) => act(async () => (el as HTMLElement).click());
const search = (value: string) =>
  act(async () => {
    const field = document.querySelector<HTMLInputElement>('input[type="search"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
const main = () => document.querySelector('[data-region="main"]')?.textContent;

afterEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  act(() => root?.unmount());
  document.body.innerHTML = '';
  document.head.querySelectorAll('link[data-app-css]').forEach((l) => l.remove());
});

// The app of the primary row (D5): it shows the page path it got and can navigate bare.
const Probe = () => {
  const { route, navigate } = useAppShell();
  return (
    <div>
      <h1>page:{route.path || 'home'}</h1>
      <button onClick={() => navigate('guide/start')}>go</button>
      <button onClick={() => navigate('b/x')}>row</button>
    </div>
  );
};
const withProbe = { '/app/a/app-1.js': Probe };

const primaryDoc = (primary: string, ...ids: string[]): Discovery => ({
  ...doc(...ids),
  primary,
});

// The route the shell gives the app must keep its identity while the raw route and the host stand:
// a new object on every shell render restarts every effect of the app that reads the shell, and
// the setPages of the app renders the shell again: a maximum update loop (a crash in the browser).
describe('the identity of the route the app reads', () => {
  let navRuns = 0;
  const NavApp = () => {
    const shell = useAppShell();
    useEffect(() => {
      navRuns += 1;
      shell.setPages([{ title: 'Guides', path: '' }]);
    }, [shell]);
    return (
      <>
        <h1>Nav app</h1>
        <Region name="nav">
          <p>Guides</p>
        </Region>
      </>
    );
  };
  const apps = { '/app/docs/app-1.js': NavApp };

  const run = async (path: string, d: Discovery) => {
    navRuns = 0;
    const errors: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      errors.push(args.map(String).join(' '));
    });
    try {
      await start(path, d, SIGNED_IN, apps);
    } finally {
      spy.mockRestore();
    }
    expect(navRuns).toBe(1);
    expect(document.querySelector('[data-error-card]')).toBeNull();
    expect(document.querySelector('[data-app="docs"]')).not.toBeNull();
    expect(document.querySelector('[data-app="docs"]')?.textContent).toContain('Nav app');
    expect(region('nav')?.textContent).toBe('Guides');
    expect(errors.join('\n')).not.toContain('Maximum update depth');
  };

  it('/connect on a primary host runs the nav effect once and stays mounted', async () => {
    await run('/connect', primaryDoc('docs', 'docs'));
  });

  it('/ on a primary host runs the nav effect once and stays mounted', async () => {
    await run('/', primaryDoc('docs', 'docs'));
  });

  it('/docs/connect without a primary row runs the nav effect once and stays mounted', async () => {
    await run('/docs/connect', doc('docs'));
  });
});

describe('the primary row (D5)', () => {
  it('/ stays / and gives the primary app the empty page', async () => {
    await start('/', primaryDoc('a', 'a', 'b'), SIGNED_IN, withProbe);
    expect(location.pathname).toBe('/');
    expect(main()).toContain('page:home');
  });

  it('a bare path is a page of the primary row, an unknown name included', async () => {
    await start('/connect', primaryDoc('a', 'a', 'b'), SIGNED_IN, withProbe);
    expect(main()).toContain('page:connect');
    await act(async () => history.replaceState(null, '', '/nope'));
    await act(async () => window.dispatchEvent(new PopStateEvent('popstate')));
    await flush();
    expect(main()).toContain('page:nope');
    expect(document.querySelector('[data-page="not-found"]')).toBeNull();
  });

  it('a path under the id of the primary row keeps the row form', async () => {
    await start('/a/connect', primaryDoc('a', 'a', 'b'), SIGNED_IN, withProbe);
    expect(location.pathname).toBe('/a/connect');
    expect(main()).toContain('page:connect');
  });

  it("a path under another row's id is that row's page as before", async () => {
    await start('/b', primaryDoc('a', 'a', 'b'));
    expect(main()).toContain('App B');
  });

  it('a name the host keeps is not a page of the primary', async () => {
    await start('/health', primaryDoc('a', 'a', 'b'));
    expect(document.querySelector('[data-page="not-found"] a[href="/"]')).not.toBeNull();
  });

  it('the site name link is / while the primary row is open', async () => {
    await start('/connect', primaryDoc('a', 'a', 'b'));
    const site = document.querySelector<HTMLAnchorElement>('.docs-brand-site');
    expect(site?.getAttribute('href')).toBe('/');
    expect(site?.getAttribute('aria-label')).toBe('A home');
  });

  it('the sections of the primary row are bare where the host serves them bare', async () => {
    await start('/connect', primaryDoc('a', 'a', 'b'));
    expect(links().map((l) => l.getAttribute('href'))).toEqual(['/', '/a/api']);
    await clickEl(links()[0]);
    expect(location.pathname).toBe('/');
    await clickEl(links()[1]);
    expect(location.pathname).toBe('/a/api');
  });

  it('the switcher marks the primary row as the current one', async () => {
    await start('/connect', primaryDoc('a', 'a', 'b'));
    const items = [...region('switcher')!.querySelectorAll('a')];
    expect(items.map((r) => r.textContent)).toEqual(['A', 'B']);
    expect(items[0]?.getAttribute('aria-current')).toBe('page');
    expect(items[1]?.getAttribute('aria-current')).toBeNull();
    await clickEl(items[1]);
    expect(location.pathname).toBe('/b');
    expect(main()).toContain('App B');
  });

  it("navigate(page) of the primary row's app goes to /page when the host serves it", async () => {
    await start('/connect', primaryDoc('a', 'a', 'b'), SIGNED_IN, withProbe);
    const go = [...document.querySelectorAll('button')].find((b) => b.textContent === 'go');
    await clickEl(go);
    expect(location.pathname).toBe('/guide/start');
    expect(main()).toContain('page:guide/start');
  });

  it('a page over a row id keeps the row form', async () => {
    await start('/connect', primaryDoc('a', 'a', 'b'), SIGNED_IN, withProbe);
    const row = [...document.querySelectorAll('button')].find((b) => b.textContent === 'row');
    await clickEl(row);
    expect(location.pathname).toBe('/a/b/x');
    expect(main()).toContain('page:b/x');
  });
});

describe('the redirect from /', () => {
  it('opens the first app row and keeps the query', async () => {
    await start('/?q=kit', doc('a', 'b'));
    expect(location.pathname).toBe('/a');
    expect(location.search).toBe('?q=kit');
    expect(main()).toContain('App A');
  });

  it('leaves a route that has an app id alone', async () => {
    await start('/b', doc('a', 'b'));
    expect(location.pathname).toBe('/b');
    expect(main()).toContain('App B');
  });

  it('stays at / when the host has no app row', async () => {
    await start('/', doc());
    expect(location.pathname).toBe('/');
    expect(main()).toContain('No extensions');
  });
});

describe('page states', () => {
  it('an unknown app id is Not found', async () => {
    await start('/nope', doc('a'));
    expect(document.querySelector('[data-page="not-found"]')).not.toBeNull();
  });

  it('a path named like an Object member is Not found, not a removed app', async () => {
    await start('/constructor', doc('a'));
    expect(document.querySelector('[data-page="not-found"]')).not.toBeNull();
  });

  it('removes: the open page of a removed app says so', async () => {
    const host = await start('/b', doc('a', 'b'));
    host.state.doc = doc('a');
    await act(async () => host.emit('extensions', { op: 'remove', id: 'b' }));
    await flush();
    expect(document.querySelector('[data-page="removed"]')?.textContent).toContain('B was removed');
    act(() => document.querySelector<HTMLElement>('[data-page="removed"] a[href="/"]')?.click());
    expect(location.pathname).toBe('/a');
  });
});

describe('regions', () => {
  it('wires every region node; nav and lead hold what the app gave', async () => {
    await start('/a', doc('a'));
    for (const name of ['lead', 'side', 'nav', 'bottom']) expect(region(name), name).not.toBeNull();
    expect(region('nav')?.textContent).toBe('Getting started');
    expect(region('lead')?.textContent).toBe('lead text');
    expect(region('aside')).toBeNull();
    expect(region('actions')).toBeNull();
  });

  it('draws setActions in the top bar: pinned with an icon as a button, the rest in "..."', async () => {
    await start('/a', doc('a'));
    const bar = document.querySelector('.docs-actions')!;
    const buttons = [...bar.querySelectorAll('button')];
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Edit page',
      'Wrap',
      'More actions',
    ]);
    expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual([null, 'true', null]);
  });
});

describe('section links', () => {
  it('are links in the top bar; the active one is the longest prefix', async () => {
    await start('/a/api/kit', doc('a'));
    expect(links().map((l) => l.textContent)).toEqual(['Guides', 'API']);
    expect(links().map((l) => l.getAttribute('href'))).toEqual(['/a/', '/a/api']);
    expect(current()).toBe('API');
    expect(links()[0]?.closest('[data-region="top"]')).not.toBeNull();
    await clickEl(links()[0]);
    expect(location.pathname).toBe('/a/');
    expect(current()).toBe('Guides');
  });

  it('a modified click is left to the browser', async () => {
    await start('/a/api/kit', doc('a'));
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
    await act(async () => links()[0]?.dispatchEvent(ev));
    expect(ev.defaultPrevented).toBe(false);
    expect(location.pathname).toBe('/a/api/kit');
  });

  it('the brand is two links: the main site and the start page of this site', async () => {
    await start('/a/api', doc('a'));
    const [main, site] = [...document.querySelectorAll<HTMLAnchorElement>('.docs-brand a')];
    expect(main?.getAttribute('aria-label')).toBe('Agentage home');
    expect(main?.getAttribute('href')).toBe('https://agentage.io');
    expect(main?.hasAttribute('target')).toBe(false);
    expect(site?.getAttribute('aria-label')).toBe('A home');
    expect(site?.getAttribute('href')).toBe('/a');
    await clickEl(site);
    expect(location.pathname).toBe('/a');
  });

  it('the main site link follows the site of the host document', async () => {
    await start('/a', { ...doc('a'), site: 'https://example.test/x' });
    expect(document.querySelector('.docs-brand-main')?.getAttribute('href')).toBe(
      'https://example.test'
    );
  });

  it('with no open app the brand is the main site link alone', async () => {
    await start('/missing', doc('a'));
    expect(document.querySelectorAll('.docs-brand a')).toHaveLength(1);
  });
});

describe('search', () => {
  it('Ctrl+K and / put the cursor in the search field', async () => {
    await start('/a', doc('a'));
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
    });
    expect(document.activeElement?.getAttribute('type')).toBe('search');
    (document.activeElement as HTMLElement).blur();
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '/' }));
    });
    expect(document.activeElement?.getAttribute('type')).toBe('search');
  });

  it('writes the text to ?q= and shows it again from the URL', async () => {
    await start('/a?q=kit', doc('a'));
    const field = document.querySelector<HTMLInputElement>('input[type="search"]')!;
    expect(field.value).toBe('kit');
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'x');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(location.search).toBe('?q=x');
  });
});

describe('account', () => {
  it('signed out shows the Sign in link of the session', async () => {
    await start('/a', doc('a'), SIGNED_OUT);
    const link = [...document.querySelectorAll('a')].find((a) => a.textContent === 'Sign in');
    expect(link?.getAttribute('href')).toBe('/shell/sign-in');
  });

  it('signed in shows the account menu; Sign out posts, then reads the session again', async () => {
    const cloud: Session = { user: USER, host: { kind: 'cloud' }, signOut: '/shell/sign-out' };
    const host = await start('/a', doc('a'), cloud);
    await clickEl(document.querySelector('[aria-label="Account: lab@example.test"]'));
    host.state.session = SIGNED_OUT;
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (m) => m.textContent === 'Sign out'
    );
    await clickEl(item);
    await flush();
    expect(host.calls).toContain('/shell/sign-out');
    expect([...document.querySelectorAll('a')].some((a) => a.textContent === 'Sign in')).toBe(true);
  });
});

describe('notices', () => {
  it('an app notice is a toast with the variant of its kind; no inbox', async () => {
    await start('/b', doc('a', 'b'));
    const toast = document.querySelector('[data-slot="toast"]');
    expect(toast?.textContent).toContain('saved b');
    expect(toast?.className).toContain('border-destructive/50');
    expect(document.querySelector('[aria-label*="nbox"]')).toBeNull();
  });
});

describe('the navbar', () => {
  it('the search writes ?q= for the app to read', async () => {
    await start('/a', doc('a'));
    await search('ROUTES');
    expect(location.search).toBe('?q=ROUTES');
  });

  it('draws the side region above the nav region, inside the navbar', async () => {
    await start('/a', doc('a'));
    const side = region('side')!;
    expect(region('nav-bar')?.contains(side)).toBe(true);
    expect(side.textContent).toBe('side controls');
    expect(
      side.compareDocumentPosition(region('nav')!) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it('holds the navbar in its own column, which draws the border', async () => {
    await start('/a', doc('a'));
    expect(region('nav-bar')?.parentElement?.classList.contains('docs-navcol')).toBe(true);
  });

  it('hides the app switcher with one app and shows the rows with several', async () => {
    await start('/a', doc('a'));
    expect(region('switcher')).toBeNull();
    act(() => root?.unmount());
    document.body.innerHTML = '';
    await start('/a', doc('a', 'b'));
    const items = [...region('switcher')!.querySelectorAll('a')];
    expect(items.map((r) => r.textContent)).toEqual(['A', 'B']);
    await clickEl(items[1]);
    expect(location.pathname).toBe('/b');
    expect(main()).toContain('App B');
  });
});

describe('the outline and the link actions', () => {
  const apps = { '/app/a/app-1.js': AppH };

  it('lists the h2 and h3 that name a target and marks one as the location', async () => {
    await start('/a', doc('a'), SIGNED_IN, apps);
    const rows = [...document.querySelectorAll('.docs-aside [data-slot="outline-item"]')];
    expect(rows.map((r) => r.textContent)).toEqual(['One', 'Two']);
    expect(rows.filter((r) => r.getAttribute('aria-current') === 'location')).toHaveLength(1);
  });

  it('a click scrolls to the heading target', async () => {
    await start('/a', doc('a'), SIGNED_IN, apps);
    const target = document.getElementById('two')!;
    const scroll = vi.fn();
    target.scrollIntoView = scroll;
    await clickEl(document.querySelectorAll('.docs-aside [data-slot="outline-item"]')[1]);
    expect(scroll).toHaveBeenCalled();
  });

  it('has no column for a page with fewer than 2 headings', async () => {
    await start('/a', doc('a'));
    expect(document.querySelector('.docs-aside')).toBeNull();
  });

  it('draws a pinned item with an href as a real link', async () => {
    await start('/a', doc('a'), SIGNED_IN, apps);
    const link = document.querySelector<HTMLAnchorElement>('.docs-actions a[aria-label="GitHub"]');
    expect(link?.getAttribute('href')).toBe('https://example.test/repo');
  });

  it('puts the link actions in the navbar as labeled rows, for the phone drawer', async () => {
    await start('/a', doc('a'), SIGNED_IN, apps);
    const rows = [...document.querySelectorAll('.docs-nav [data-region="links"] a')];
    expect(rows.map((r) => r.textContent)).toEqual(['GitHub']);
    expect(rows[0]?.getAttribute('href')).toBe('https://example.test/repo');
  });
});

describe('the navigation groups', () => {
  const groupRows = () => [...document.querySelectorAll('[data-region="groups"] > li')];

  it('draws the manifest groups with the group of the open page open and the others shut', async () => {
    await start('/a/guide/start', navDoc());
    expect(groupRows().map((r) => r.textContent)).toEqual(['Guides', 'Overview', 'Start', 'API']);
    const link = document.querySelector<HTMLAnchorElement>(
      '[data-region="groups"] [aria-current="page"]'
    );
    expect(link?.textContent).toBe('Start');
    expect(link?.getAttribute('href')).toBe('/a/guide/start');
  });

  it('opens a shut group by its row and keeps the choice for the next load', async () => {
    await start('/a/guide/start', navDoc());
    const api = document.querySelector<HTMLElement>(
      '[data-region="groups"] button[aria-expanded="false"]'
    );
    expect(api?.textContent).toBe('API');
    await clickEl(api);
    expect(groupRows().map((r) => r.textContent)).toContain('Routes');
    expect(JSON.parse(localStorage.getItem('ag.docs.nav.a') ?? '{}')).toMatchObject({ g1: true });
    act(() => root?.unmount());
    document.body.innerHTML = '';
    await start('/a/guide/start', navDoc());
    expect(groupRows().map((r) => r.textContent)).toContain('Routes');
  });

  it('opens the group of the open page over a stored close', async () => {
    localStorage.setItem('ag.docs.nav.a', JSON.stringify({ Guides: false }));
    await start('/a/guide/start', navDoc());
    expect(groupRows().map((r) => r.textContent)).toContain('Start');
  });

  it('ArrowRight opens a group row and ArrowLeft shuts it', async () => {
    await start('/a/guide/start', navDoc());
    const api = document.querySelector<HTMLElement>(
      '[data-region="groups"] button[aria-expanded="false"]'
    )!;
    const press = (key: string) =>
      act(async () => void api.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })));
    await press('ArrowRight');
    expect(api.getAttribute('aria-expanded')).toBe('true');
    await press('ArrowLeft');
    expect(api.getAttribute('aria-expanded')).toBe('false');
  });

  it('draws flat items with no group row', async () => {
    await start('/a/x', navDoc([{ title: 'X', path: 'x' }]));
    expect(groupRows().map((r) => r.textContent)).toEqual(['X']);
  });

  it('the primary app answers not found outside its nav, but the root page always opens', async () => {
    const nav = [{ title: 'X', path: 'x' }];
    await start('/other', navDoc(nav, 'a'));
    expect(document.body.textContent).toContain('Not found');
    act(() => root?.unmount());
    document.body.innerHTML = '';
    await start('/', navDoc(nav, 'a'));
    expect(document.body.textContent).not.toContain('Not found');
  });

  it('an app with a pages list opens a page of the list and answers not found for any other path', async () => {
    const decl = (path: string) => {
      const d = navDoc([{ title: 'X', path: 'x' }]);
      d.extensions[0]!.app!.pages = ['/theming', '/c/*'];
      return start(path, d);
    };
    for (const ok of ['/a/theming', '/a/c/deep/er', '/a/x']) {
      await decl(ok);
      expect(document.body.textContent, ok).not.toContain('Not found');
      act(() => root?.unmount());
      document.body.innerHTML = '';
    }
    await decl('/a/c');
    expect(document.body.textContent).toContain('Not found');
  });

  it('an app that is not the primary keeps every path, and no row is current on not found', async () => {
    await start('/a/other', navDoc([{ title: 'X', path: 'x' }]));
    expect(document.body.textContent).not.toContain('Not found');
    act(() => root?.unmount());
    document.body.innerHTML = '';
    await start('/zzz', navDoc([{ title: 'X', path: 'x' }], 'a'));
    expect(document.querySelector('[data-region="groups"] [aria-current]')).toBeNull();
  });

  it('two groups with one title open and shut apart', async () => {
    const twin = (id: string) => ({ title: 'Ref', items: [{ title: `Page ${id}`, path: id }] });
    await start('/a/a', navDoc([twin('a'), twin('b')]));
    const rows = () =>
      [...document.querySelectorAll('[data-region="groups"] a')].map((a) => a.textContent);
    expect(rows()).toEqual(['Page a']);
    const heads = document.querySelectorAll<HTMLElement>(
      '[data-region="groups"] button[aria-expanded]'
    );
    await clickEl(heads[2]);
    expect(rows()).toEqual(['Page a', 'Page b']);
  });

  it('a group shut on its own page stays shut only on that page visit', async () => {
    await start('/a/guide/start', navDoc());
    const head = () =>
      document.querySelector<HTMLElement>('[data-region="groups"] button[aria-expanded]')!;
    await clickEl(head());
    expect(head().getAttribute('aria-expanded')).toBe('false');
    await act(async () => void history.pushState(null, '', '/a/api/routes'));
    await act(async () => void window.dispatchEvent(new PopStateEvent('popstate')));
    await act(async () => void history.pushState(null, '', '/a/guide/start'));
    await act(async () => void window.dispatchEvent(new PopStateEvent('popstate')));
    expect(head().getAttribute('aria-expanded')).toBe('true');
  });

  it('a modified click on a nav row keeps the browser link handling', async () => {
    await start('/a', navDoc());
    const link = [...document.querySelectorAll<HTMLAnchorElement>('[data-region="groups"] a')][1]!;
    const ev = new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true });
    await act(async () => void link.dispatchEvent(ev));
    expect(ev.defaultPrevented).toBe(false);
    expect(location.pathname).toBe('/a');
  });

  it('a link click navigates inside the shell and a group row does not', async () => {
    await start('/a', navDoc());
    await clickEl([...document.querySelectorAll('[data-region="groups"] a')][1]);
    expect(location.pathname).toBe('/a/guide/start');
  });

  it('the search opens every group with a hit and keeps nothing', async () => {
    localStorage.clear();
    await start('/a', navDoc());
    await search('rout');
    expect(groupRows().map((r) => r.textContent)).toEqual(['API', 'Routes']);
    expect(localStorage.getItem('ag.docs.nav.a')).toBe(JSON.stringify({ g0: true }));
    await search('nothing');
    expect(document.querySelector('.docs-nav-empty')?.textContent).toContain('nothing');
  });
});

describe('the drawer', () => {
  const docs = () => document.querySelector('.docs');
  const menu = () => document.querySelector('[aria-label="Open the navigation"]');

  it('opens with the menu button and a page change closes it', async () => {
    await start('/a', doc('a'));
    expect(docs()?.classList.contains('nav-open')).toBe(false);
    await clickEl(menu());
    expect(docs()?.classList.contains('nav-open')).toBe(true);
    await clickEl(region('nav')?.querySelector('button'));
    expect(location.pathname).toBe('/a/guide/start');
    expect(docs()?.classList.contains('nav-open')).toBe(false);
  });

  it('stays closed when the user comes back to the page it was opened on', async () => {
    await start('/a', doc('a'));
    await clickEl(menu());
    await clickEl(region('nav')?.querySelector('button'));
    await act(async () => history.replaceState(null, '', '/a'));
    await act(async () => window.dispatchEvent(new PopStateEvent('popstate')));
    expect(docs()?.classList.contains('nav-open')).toBe(false);
  });

  it('a second press on the menu button closes it', async () => {
    await start('/a', doc('a'));
    await clickEl(menu());
    await clickEl(document.querySelector('[aria-label="Close the navigation"][aria-expanded]'));
    expect(docs()?.classList.contains('nav-open')).toBe(false);
  });

  it('the scrim and Escape close it', async () => {
    await start('/a', doc('a'));
    await clickEl(menu());
    await clickEl(document.querySelector('.docs-scrim'));
    expect(docs()?.classList.contains('nav-open')).toBe(false);
    await clickEl(menu());
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(docs()?.classList.contains('nav-open')).toBe(false);
  });

  it('Escape gives the focus back to the menu button', async () => {
    await start('/a', navDoc());
    await clickEl(menu());
    (document.querySelector('[data-region="groups"] a') as HTMLElement).focus();
    await act(async () => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(document.activeElement).toBe(document.querySelector('.docs-menu button'));
  });
});
