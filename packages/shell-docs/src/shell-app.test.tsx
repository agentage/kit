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

const SESSION: Session = { user: { id: 'u1', email: 'lab@example.test' }, host: { kind: 'local' } };
const row = (id: string, order: number) => ({
  id,
  version: '0.1.0',
  app: { title: id, order, entry: `/app/${id}/app-1.js`, css: `/app/${id}/app-1.css` },
});
const doc = (...ids: string[]): Discovery => ({
  host: 'local',
  extensions: ids.map((id, i) => row(id, i + 1)),
});

const AppB = () => {
  const { notify } = useAppShell();
  useEffect(() => notify({ text: 'saved b', kind: 'error' }), [notify]);
  return <h1>App B</h1>;
};

let root: Root | null = null;
const flush = () => act(async () => new Promise((done) => setTimeout(done, 0)));
const start = async (path: string, d: Discovery) => {
  history.replaceState(null, '', path);
  const host = fakeHost(structuredClone(d), SESSION);
  host.modules.set('/app/a/app-1.js', () => (
    <div>
      <h1>App A</h1>
      <Region name="lead">
        <span>lead text</span>
      </Region>
      <Region name="aside">
        <p>aside text</p>
      </Region>
    </div>
  ));
  host.modules.set('/app/b/app-1.js', AppB);
  const div = document.body.appendChild(document.createElement('div'));
  root = createRoot(div);
  await act(async () => root?.render(<ShellApp deps={host.deps} />));
  await flush();
  await flush();
  return host;
};
const region = (name: string) => document.querySelector(`[data-region="${name}"]`);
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
    expect(document.querySelector('[data-page="removed"]')?.textContent).toContain('b was removed');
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

describe('notices', () => {
  it('an app notice is a toast with the variant of its kind; no inbox', async () => {
    await start('/b', doc('a', 'b'));
    const toast = document.querySelector('[data-slot="toast"]');
    expect(toast?.textContent).toContain('saved b');
    expect(toast?.className).toContain('border-destructive/50');
    expect(document.querySelector('[aria-label*="nbox"]')).toBeNull();
  });
});
