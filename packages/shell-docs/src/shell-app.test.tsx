// @vitest-environment jsdom
import type { Discovery, Session } from '@agentage/shell-core';
import { fakeHost } from '@agentage/shell-core/test-support';
import { act } from 'react';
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

let root: Root | null = null;
const flush = () => act(async () => new Promise((done) => setTimeout(done, 0)));
const start = async (path: string, d: Discovery) => {
  history.replaceState(null, '', path);
  const host = fakeHost(structuredClone(d), SESSION);
  host.modules.set('/app/a/app-1.js', () => <h1>App A</h1>);
  host.modules.set('/app/b/app-1.js', () => <h1>App B</h1>);
  const div = document.body.appendChild(document.createElement('div'));
  root = createRoot(div);
  await act(async () => root?.render(<ShellApp deps={host.deps} />));
  await flush();
  await flush();
};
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
    expect(main()).toBe('');
  });
});
