// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAppPreferences, useAppShell } from '@agentage/app';
import { createView, type Discovery } from '@agentage/shell-core';
import { ShellApp } from './shell-app.js';
import { DOC, Fixture, Probe, fakeHost } from '@agentage/shell-core/test-support';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const flush = () => act(async () => new Promise((done) => setTimeout(done, 0)));
const main = () => document.querySelector('#main')!;
const navTitles = () =>
  [...document.querySelectorAll('#nav a.row:not([data-depth])')].map((r) => r.textContent);
const PREFS = '/api/platform/preferences?limit=200';
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const listOf = (enabled: Record<string, boolean>) =>
  json({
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

// The lab rows with the manager of the switches in place of throws.
const MANAGED: Discovery = {
  ...DOC,
  extensions: DOC.extensions.map((x) =>
    x.id === 'throws'
      ? { ...x, id: 'marketplace', app: { ...x.app!, title: 'Marketplace', shell: ['extensions'] } }
      : x
  ),
};

// The shell on `path` of a host of `kind`; `prefs` answers the one preferences read.
const start = async (
  path: string,
  prefs: (url: string, init?: RequestInit) => Response | Promise<Response>,
  kind = 'cloud',
  doc: Discovery = MANAGED,
  preferences?: string
) => {
  const host = fakeHost(structuredClone(doc), {
    user: { id: 'u1' },
    host: { kind },
    ...(preferences && { preferences }),
  });
  host.modules.set('/app/probe/app-1.js', Probe);
  host.modules.set('/app/fixture/app-1.js', Fixture);
  host.modules.set('/app/throws/app-1.js', Switcher);
  const base = host.deps.fetch;
  const fetchImpl = (async (input, init) =>
    String(input).startsWith('/api/platform/preferences')
      ? prefs(String(input), init)
      : base(input, init)) as typeof fetch;
  history.replaceState(null, '', path);
  const div = Object.assign(document.createElement('div'), { id: 'host' });
  document.body.append(div);
  root = createRoot(div);
  await act(async () =>
    root?.render(
      <ShellApp
        deps={{ ...host.deps, fetch: fetchImpl }}
        version="0.1.0"
        view={createView('web')}
      />
    )
  );
  await flush();
  await flush();
  return host;
};

// A lab app: what it may switch, its own document, and a button that switches fixture off.
const Switcher = () => {
  const { extensions } = useAppShell();
  const { data } = useAppPreferences();
  return (
    <div data-switcher={extensions ? 'yes' : 'no'} data-own={JSON.stringify(data)}>
      <button onClick={() => void extensions?.set('fixture', false)}>Switch fixture off</button>
    </div>
  );
};

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as typeof window.matchMedia;
});
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

describe('the nav hides what the user switched off', () => {
  it('hides the row, and a direct URL shows the switched-off state, not the app', async () => {
    const read = vi.fn(() => listOf({ fixture: false, probe: true }));
    await start('/fixture', read);
    expect(navTitles()).toEqual(['Probe', 'Marketplace']);
    expect(main().querySelector('[data-page="switched-off"]')?.textContent).toContain(
      'Fixture is off for you'
    );
    expect(main().querySelector('[data-app="fixture"]')).toBeNull();
    expect(read).toHaveBeenCalledOnce();
  });

  it('/ opens the first row the user did not switch off', async () => {
    await start('/', () => listOf({ probe: false }));
    expect(location.pathname).toBe('/fixture');
    expect(main().textContent).toContain('Fixture');
    expect(navTitles()).toEqual(['Fixture', 'Marketplace']);
  });

  it('never hides the app that manages the switches, and names it on the off page', async () => {
    const doc = structuredClone(DOC);
    doc.extensions = doc.extensions.map((x) =>
      x.id === 'throws'
        ? {
            ...x,
            id: 'marketplace',
            app: { ...x.app!, title: 'Marketplace', shell: ['extensions'] },
          }
        : x
    );
    await start('/fixture', () => listOf({ marketplace: false, fixture: false }), 'cloud', doc);
    expect(navTitles()).toEqual(['Probe', 'Marketplace']);
    expect(main().textContent).toContain('Turn it on again in Marketplace.');
  });

  it('with no manager installed the choices hide nothing (no way back in this shell)', async () => {
    await start('/fixture', () => listOf({ fixture: false }), 'cloud', DOC);
    expect(navTitles()).toEqual(['Probe', 'Fixture', 'Throws']);
    expect(main().querySelector('[data-app="fixture"]')).not.toBeNull();
  });
});

describe('the path of the preferences', () => {
  const asked = async (preferences?: string) => {
    const host = await start('/fixture', () => listOf({}), 'cloud', MANAGED, preferences);
    return host.calls.filter((url) => url.endsWith('?limit=200'));
  };

  it('is the one that the host names in the session', async () => {
    expect(await asked('/api/account/prefs')).toEqual(['/api/account/prefs?limit=200']);
  });

  it.each([undefined, 'https://evil.test/api/x', '//evil.test/api/x'])(
    'is the default with %s in the session',
    async (path) => {
      const read = vi.fn(() => listOf({}));
      await start('/fixture', read, 'cloud', MANAGED, path);
      expect(read).toHaveBeenCalledExactlyOnceWith(PREFS, expect.anything());
    }
  );
});

describe('preferences unavailable: everything visible, no error surface', () => {
  it.each([
    ['404', () => json({ success: false, error: { code: 'NOT_FOUND' } }, 404)],
    ['401', () => json({ success: false, error: { code: 'UNAUTHORIZED' } }, 401)],
    ['500', () => json({ success: false, error: { code: 'INTERNAL' } }, 500)],
    ['a network error', () => Promise.reject(new TypeError('offline'))],
  ])('%s', async (_name, answer) => {
    const read = vi.fn(answer);
    await start('/fixture', read);
    expect(navTitles()).toEqual(['Probe', 'Fixture', 'Marketplace']);
    expect(main().querySelector('[data-app="fixture"]')).not.toBeNull();
    expect(document.querySelector('[role="alert"]')).toBeNull();
    expect(read).toHaveBeenCalledOnce();
  });

  it('a local host asks nothing and shows every row', async () => {
    const read = vi.fn(() => listOf({ fixture: false }));
    await start('/probe', read, 'local');
    expect(read).not.toHaveBeenCalled();
    expect(navTitles()).toEqual(['Probe', 'Fixture', 'Marketplace']);
  });

  it('holds the nav and the app until the read settles, then shows them', async () => {
    let answer: (r: Response) => void = () => undefined;
    await start('/', () => new Promise<Response>((ok) => (answer = ok)));
    expect(navTitles()).toEqual([]);
    // The panel is pending (its middle hidden by css), so no "No extensions installed" flash.
    expect(document.querySelector('#nav')?.hasAttribute('data-pending')).toBe(true);
    expect(location.pathname).toBe('/');
    await act(async () => answer(listOf({ probe: false })));
    await flush();
    expect(location.pathname).toBe('/fixture');
    expect(navTitles()).toEqual(['Fixture', 'Marketplace']);
    expect(document.querySelector('#nav')?.hasAttribute('data-pending')).toBe(false);
  });
});

describe('the app api of preferences', () => {
  // The throws row with app.shell, under the id marketplace (or another id, which gets nothing).
  const managed = (id = 'marketplace') => {
    const doc = structuredClone(DOC);
    doc.extensions = doc.extensions.map((x) =>
      x.id === 'throws' ? { ...x, id, app: { ...x.app!, shell: ['extensions' as const] } } : x
    );
    return doc;
  };
  const list = (body: unknown[]) => () => json({ success: true, data: body });
  const own = {
    extensionId: 'throws',
    data: { view: 'grid' },
    etag: '"t1"',
    updatedAt: '2026-12-13T10:00:00.000Z',
  };

  it('an app without app.shell gets no switches, and its own document only', async () => {
    await start('/throws', list([own]), 'cloud', DOC);
    const app = main().querySelector('[data-switcher]');
    expect(app?.getAttribute('data-switcher')).toBe('no');
    expect(app?.getAttribute('data-own')).toBe('{"view":"grid"}');
  });

  it('a served row of another id with app.shell gets no switches', async () => {
    await start('/throws', list([]), 'cloud', managed('throws'));
    expect(main().querySelector('[data-switcher]')?.getAttribute('data-switcher')).toBe('no');
  });

  it('the manager app switches a row off: one PUT of the shell document, the nav drops it', async () => {
    const saved = { ...own, extensionId: 'shell', data: { enabled: { fixture: false } } };
    const puts: unknown[] = [];
    const answer = (url: string, init?: RequestInit) => {
      if (url === PREFS) return json({ success: true, data: [] });
      puts.push({ url, ...init?.headers, body: JSON.parse(String(init?.body)) });
      return json({ success: true, data: saved }, 201);
    };
    await start('/marketplace', answer, 'cloud', managed());
    expect(main().querySelector('[data-switcher]')?.getAttribute('data-switcher')).toBe('yes');
    expect(navTitles()).toEqual(['Probe', 'Fixture', 'Throws']);
    await act(async () =>
      main().querySelector<HTMLButtonElement>('[data-switcher] button')?.click()
    );
    await flush();
    expect(puts).toEqual([
      {
        url: '/api/platform/preferences/shell',
        Accept: 'application/json',
        'Content-Type': 'application/json',
        'If-None-Match': '*',
        body: { data: { enabled: { fixture: false } } },
      },
    ]);
    expect(navTitles()).toEqual(['Probe', 'Throws']);
  });
});
