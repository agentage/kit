// @vitest-environment jsdom
import { Region, useAppShell } from '@agentage/app';
import type { Discovery, Session } from '@agentage/shell-core';
import { fakeHost } from '@agentage/shell-core/test-support';
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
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

const AppA = () => {
  const { setPages } = useAppShell();
  useEffect(() => {
    setPages([
      { title: 'Guides', path: '' },
      { title: 'API', path: 'api' },
    ]);
  }, [setPages]);
  return (
    <div>
      <h1>App A</h1>
      <Region name="lead">
        <span>lead text</span>
      </Region>
      <Region name="aside">
        <p>aside text</p>
      </Region>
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
const start = async (path: string, d: Discovery, session: Session = SIGNED_IN) => {
  history.replaceState(null, '', path);
  const host = fakeHost(structuredClone(d), session);
  host.modules.set('/app/a/app-1.js', AppA);
  host.modules.set('/app/b/app-1.js', AppB);
  const div = document.body.appendChild(document.createElement('div'));
  root = createRoot(div);
  await act(async () => root?.render(<ShellApp deps={host.deps} />));
  await flush();
  await flush();
  return host;
};
const region = (name: string) => document.querySelector(`[data-region="${name}"]`);
const links = () =>
  [...document.querySelectorAll('.docs-top [aria-label="Sections"] a')] as HTMLAnchorElement[];
const current = () => document.querySelector('[aria-current="page"]')?.textContent;
const clickEl = (el: Element | null | undefined) => act(async () => (el as HTMLElement).click());
const main = () => document.querySelector('[data-region="main"]')?.textContent;

afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
  document.head.querySelectorAll('link[data-app-css]').forEach((l) => l.remove());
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
  });
});

describe('regions', () => {
  it('wires every region node; aside and lead hold what the app gave', async () => {
    await start('/a', doc('a'));
    for (const name of ['lead', 'aside', 'notices', 'bottom'])
      expect(region(name), name).not.toBeNull();
    expect(region('aside')?.textContent).toBe('aside text');
    expect(region('lead')?.textContent).toBe('lead text');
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

  it('the brand is one link named after the open app, or Agentage alone', async () => {
    await start('/a', doc('a'));
    const brand = document.querySelector<HTMLAnchorElement>('.docs-brand');
    expect(brand?.getAttribute('aria-label')).toBe('Agentage A');
    expect(brand?.getAttribute('href')).toBe('/a');
    await act(async () => history.replaceState(null, '', '/missing'));
    await act(async () => window.dispatchEvent(new PopStateEvent('popstate')));
    expect(document.querySelector('.docs-brand')?.getAttribute('aria-label')).toBe('Agentage');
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
