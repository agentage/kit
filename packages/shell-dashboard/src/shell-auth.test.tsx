// @vitest-environment jsdom
import { AppApiError, useAppHost } from '@agentage/app';
import { createView, type Session } from '@agentage/shell-core';
import { DOC, fakeHost } from '@agentage/shell-core/test-support';
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShellApp } from './shell-app.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const USER = { id: 'u1', email: 'lab@example.test' };
const CLOUD: Session = { user: USER, host: { kind: 'cloud' }, signOut: '/shell/sign-out' };
const OUT: Session = { user: null, host: { kind: 'cloud' }, signIn: '/__sign-in' };
const apis = new Set<unknown>();
const errorOf = (e: unknown) => (e instanceof AppApiError ? `${e.status}` : 'failed');

// A test app: n parallel api calls, the result or the error status; the auth calls.
const Caller = () => {
  const { api, signIn, signOut } = useAppHost();
  const [out, setOut] = useState('');
  apis.add(api);
  const call = (n: number) =>
    void Promise.all(Array.from({ length: n }, () => api('/x'))).then(
      () => setOut('ok'),
      (e: unknown) => setOut(errorOf(e))
    );
  return (
    <div>
      <button onClick={() => call(1)}>One</button>
      <button onClick={() => call(3)}>Three</button>
      <button onClick={signIn}>In</button>
      <button onClick={() => void signOut()}>Out</button>
      <output>{out}</output>
    </div>
  );
};

let root: Root | null = null;
const flush = () => act(async () => new Promise((done) => setTimeout(done, 0)));
const click = (text: string) =>
  act(async () =>
    [...document.querySelectorAll('button')].find((b) => b.textContent === text)?.click()
  );

// The probe app on /probe on a cloud host; `/api/probe/x` answers `status`.
const start = async (status = 200) => {
  const host = fakeHost(structuredClone(DOC), CLOUD);
  host.modules.set('/app/probe/app-1.js', Caller);
  const inner = host.deps.fetch;
  const api = { status, authDown: false };
  const fetch = vi.fn((async (input, init) => {
    if (String(input) === '/shell/sign-out') host.state.session = OUT;
    if (String(input) === '/shell/session' && api.authDown)
      return new Response('', { status: 503 });
    if (String(input) !== '/api/probe/x') return inner(input, init);
    return new Response('{"success":false,"error":{"code":"NO"}}', { status: api.status });
  }) as typeof globalThis.fetch);
  history.replaceState(null, '', '/probe');
  root = createRoot(document.body.appendChild(document.createElement('div')));
  const view = createView('web');
  await act(async () =>
    root?.render(<ShellApp deps={{ ...host.deps, fetch }} version="0.1.0" view={view} />)
  );
  await flush();
  await flush();
  return {
    host,
    api,
    reads: () => fetch.mock.calls.filter(([u]) => u === '/shell/session').length,
  };
};
const app = () => document.querySelector('[data-app="probe"]');
const signInPage = () => document.querySelector('[data-page="sign-in"]');

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as typeof window.matchMedia;
});
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

describe('the shell handles a 401 of an app api', () => {
  it('signed out on the re-read: one session read, then the sign-in screen; the app is gone', async () => {
    const { host, reads } = await start(401);
    const before = reads();
    host.state.session = OUT;
    await click('One');
    await flush();
    expect(reads() - before).toBe(1);
    expect(app()).toBeNull();
    expect(signInPage()).not.toBeNull();
  });

  it('still signed in: the app gets the 401 as an error, no sign-in screen', async () => {
    const { reads } = await start(401);
    const before = reads();
    await click('One');
    await flush();
    expect(reads() - before).toBe(1);
    expect(app()?.querySelector('output')?.textContent).toBe('401');
    expect(signInPage()).toBeNull();
  });

  it('a burst of 401s, and another just after, make one session read', async () => {
    const { reads } = await start(401);
    const before = reads();
    await click('Three');
    await flush();
    await click('One');
    await flush();
    expect(reads() - before).toBe(1);
    expect(app()).not.toBeNull();
  });

  it('a re-read that fails (auth down, 503) is not a sign-out: the app gets the 401', async () => {
    const { host, api, reads } = await start(401);
    host.state.session = OUT;
    api.authDown = true;
    const before = reads();
    await click('One');
    await flush();
    expect(reads() - before).toBeGreaterThan(0);
    expect(app()?.querySelector('output')?.textContent).toBe('401');
    expect(signInPage()).toBeNull();
  });

  it('403 and 503 are app errors: no session read, no sign-out', async () => {
    const { api, reads } = await start(403);
    const before = reads();
    await click('One');
    await flush();
    api.status = 503;
    await click('One');
    await flush();
    expect(reads() - before).toBe(0);
    expect(app()?.querySelector('output')?.textContent).toBe('503');
  });
});

describe('signIn and signOut of an app', () => {
  it('signOut runs the session sign-out, then the shell shows the sign-in screen', async () => {
    await start();
    await click('Out');
    await flush();
    expect(app()).toBeNull();
    expect(signInPage()).not.toBeNull();
  });

  it('signIn while signed in reads the session once; the app stays', async () => {
    const { reads } = await start();
    const before = reads();
    await click('In');
    await flush();
    expect(reads() - before).toBe(1);
    expect(app()).not.toBeNull();
  });

  it('a session read that changes nothing keeps the app adapter and its api', async () => {
    const { host, reads } = await start();
    apis.clear();
    await click('One');
    const before = reads();
    await act(async () => host.emit('session'));
    await flush();
    await click('One');
    await flush();
    expect(reads() - before).toBe(1);
    expect(apis.size).toBe(1);
  });
});
