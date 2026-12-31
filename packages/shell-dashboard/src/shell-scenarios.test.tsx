// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createView, type Discovery, type Session } from '@agentage/shell-core';
import { ShellApp } from './shell-app.js';
import { DOC, Probe, fakeHost } from '@agentage/shell-core/test-support';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const flush = () => act(async () => new Promise((done) => setTimeout(done, 0)));
const page = (name: string) => document.querySelector(`[data-page="${name}"]`);
const rowLabels = () =>
  [...document.querySelectorAll('[data-shell-area="search"] > .row .lbl')].map(
    (l) => l.textContent
  );

const IN: Session = { user: { id: 'u1' }, host: { kind: 'local' } };
const EMPTY: Discovery = { ...DOC, extensions: [] };

// `session` null: /shell/session answers 503; `hang`: it never answers.
const start = async (doc: Discovery, session: Session | null, path = '/', hang = false) => {
  const host = fakeHost(structuredClone(doc), session ?? undefined);
  host.modules.set('/app/probe/app-1.js', Probe);
  const real = host.deps.fetch;
  const deps = {
    ...host.deps,
    fetch: (async (input, init) => {
      if (String(input) !== '/shell/session') return real(input, init);
      if (hang) return new Promise<Response>(() => undefined);
      return session === null ? new Response('down', { status: 503 }) : real(input, init);
    }) as typeof fetch,
  };
  history.replaceState(null, '', path);
  const div = document.createElement('div');
  document.body.append(div);
  root = createRoot(div);
  await act(async () =>
    root?.render(<ShellApp deps={deps} version="0.1.0" view={createView('web')} />)
  );
  await flush();
  await flush();
};

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as typeof window.matchMedia;
});
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

describe('the shell with no extension', () => {
  it('shows the welcome page, an empty Apps line and no title select', async () => {
    await start(EMPTY, IN);
    expect(page('welcome')?.textContent).toContain('Install your first extension');
    expect(page('welcome')?.querySelector('a')?.getAttribute('href')).toBe(
      'https://agentage.io/docs'
    );
    expect(document.querySelector('[data-shell-area="apps"]')?.textContent).toContain(
      'Your apps show here.'
    );
    const h1 = [...document.querySelectorAll('h1')];
    expect(h1.map((h) => [h.dataset.shellArea, h.textContent])).toEqual([['title', 'Welcome']]);
    expect(document.querySelector('[data-shell-area="title"] button')).toBeNull();
    expect(document.querySelector('[data-region="lead"]')?.getAttribute('data-region')).toBe(
      'lead'
    );
    expect(document.querySelector('[data-region="nav"]')?.childNodes.length).toBe(0);
    expect(document.querySelector('#main')?.getAttribute('data-shell-area')).toBe('welcome');
    expect(document.querySelector('[data-region="main"]')).toBeNull();
    expect(location.pathname).toBe('/');
  });

  it('the welcome page gives the first install command with a copy button', async () => {
    await start(EMPTY, IN);
    expect(page('welcome')?.querySelector('code')?.textContent).toBe(
      'agentage extension install market'
    );
    const copy = [...(page('welcome')?.querySelectorAll('button') ?? [])].map(
      (b) => b.getAttribute('aria-label') ?? b.textContent
    );
    expect(copy.join()).toContain('Copy the command');
  });

  it.each(['/market', '/factory', '/inbox'])(
    '%s with no such extension is the plain Not found page',
    async (path) => {
      await start(EMPTY, IN, path);
      expect(page('not-found')).not.toBeNull();
      expect(page('not-installed')).toBeNull();
    }
  );

  it('the left panel has Search only, no shell rows, no right panel toggle', async () => {
    await start(EMPTY, IN);
    expect(rowLabels()).toEqual(['Search']);
    expect(document.querySelector('[aria-label="Install extension"]')).toBeNull();
    expect(document.querySelector('[data-shell-area="pinned"]')).toBeNull();
    expect(document.querySelector('[aria-label="Show right panel"]')).toBeNull();
  });

  it('an unknown path is still Not found', async () => {
    await start(EMPTY, IN, '/nope');
    expect(page('not-found')).not.toBeNull();
  });
});

describe('the shell signed out', () => {
  const OUT: Session = { user: null, host: { kind: 'local' }, signIn: '/shell/sign-in' };

  const link = () => page('sign-in')?.querySelector('a[data-sign-in]') ?? null;

  it('shows the sign-in page in place of the frame, focus on its main', async () => {
    const signIn = 'https://auth.agentage.io/sign-in';
    await start(DOC, { ...OUT, host: { kind: 'cloud' }, signIn }, '/probe');
    expect(link()?.getAttribute('href')).toBe(signIn);
    expect(document.activeElement).toBe(document.querySelector('#main'));
    expect(document.title).toBe('Sign in - agentage');
    for (const part of ['[data-app="probe"]', 'nav.side', '[data-region]', 'aside'])
      expect(document.querySelector(part), part).toBeNull();
    expect(document.querySelectorAll('h1')).toHaveLength(1);
    expect(document.querySelector('.desk-reserve')).not.toBeNull();
    expect(document.querySelector('a.skip')?.getAttribute('href')).toBe('#main');
  });

  it('shows the Memory picture only when the host lists memory', async () => {
    const memory = { ...DOC.extensions[0]!, id: 'memory' };
    await start({ ...DOC, extensions: [memory] }, OUT);
    expect(document.querySelector('.so-picture h2')?.textContent).toContain('Owned by you.');
    act(() => root?.unmount());
    document.body.innerHTML = '';
    await start(DOC, OUT);
    expect(document.querySelector('.so-picture')).toBeNull();
  });

  it('a signIn link that fails safeSignIn gives an error and no sign-in button', async () => {
    await start(DOC, { ...OUT, signIn: 'javascript:alert(1)' });
    expect(link()).toBeNull();
    expect(page('sign-in')?.querySelector('[role="alert"]')?.textContent).toContain('no sign-in');
  });

  it('a session that cannot be read: an error line and Try again', async () => {
    await start(DOC, null);
    expect(page('sign-in')?.querySelector('[role="alert"]')?.textContent).toContain(
      'sent no session'
    );
    expect(link()).toBeNull();
    expect(page('sign-in')?.textContent).toContain('Try again');
  });

  it('while the session read is pending nothing is signed out yet', async () => {
    await start(DOC, IN, '/', true);
    expect(page('sign-in')).toBeNull();
    expect(document.querySelector('#main')?.textContent).toBe('');
    expect(document.querySelector('nav.side')?.hasAttribute('data-pending')).toBe(true);
  });

  it('on a cloud host in a browser the mark links to the main site', async () => {
    const site = 'https://main.example';
    await start({ ...DOC, site }, { ...OUT, host: { kind: 'cloud' }, signIn: '/in' });
    expect(document.querySelector('.so-head a')?.getAttribute('href')).toBe(site);
  });
});
