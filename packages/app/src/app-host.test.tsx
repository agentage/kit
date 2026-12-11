// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppHost } from './app.types.js';
import { useAppHost } from './index.js';
import { createTestRecord, TestHost } from './test-host.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

const read = async (props: Partial<Parameters<typeof TestHost>[0]> = {}) => {
  let seen: AppHost | undefined;
  const Probe = () => {
    seen = useAppHost();
    return null;
  };
  root = createRoot(document.body.appendChild(document.createElement('div')));
  await act(async () =>
    root?.render(
      <TestHost id="probe" {...props}>
        <Probe />
      </TestHost>
    )
  );
  return seen!;
};

describe('useAppHost C7', () => {
  it('gives extension { id, version } and host { kind, url } of the adapter', async () => {
    const at = { kind: 'cloud', url: 'https://probe.next.agentage.io' } as const;
    const host = await read({ version: '0.9.0', at });
    expect(host.extension).toEqual({ id: 'probe', version: '0.9.0' });
    expect(host.host).toEqual(at);
  });

  it('fetch gives the status and headers of its own api; api still gives the data', async () => {
    const refused = new Response('{"success":false}', { status: 400, headers: { 'X-Id': 'a' } });
    const reply = ({ path }: { path: string }) => (path === '/bad' ? refused : { path });
    const host = await read({ reply });
    const res = await host.fetch('/bad', { method: 'PUT' });
    expect([res.status, res.headers.get('X-Id')]).toEqual([400, 'a']);
    expect(await host.api('/ok')).toEqual({ path: '/ok' });
  });

  it('the test host defaults to a local host', async () => {
    const host = await read();
    expect(host.host.kind).toBe('local');
    expect(host.extension.version).toBe('0.0.0');
  });

  it('gives platform, layout, user and scopes; defaults web, wide and the test user', async () => {
    const host = await read();
    expect([host.platform, host.layout, host.user?.id]).toEqual(['web', 'wide', 'u-test']);
    const set = await read({ platform: 'desktop', layout: 'phone', user: null, scopes: ['a'] });
    expect([set.platform, set.layout, set.user, set.scopes]).toEqual([
      'desktop',
      'phone',
      null,
      ['a'],
    ]);
  });

  it('signIn and signOut go to the shell; the test record lists them in order', async () => {
    const record = createTestRecord();
    const host = await read({ record });
    host.signIn();
    await host.signOut();
    expect(record.auth).toEqual(['signIn', 'signOut']);
  });

  it('layout is live: a new layout renders the app again with it', async () => {
    const seen: string[] = [];
    const Probe = () => (seen.push(useAppHost().layout), null);
    const tree = (layout: 'wide' | 'narrow') => (
      <TestHost id="probe" layout={layout}>
        <Probe />
      </TestHost>
    );
    root = createRoot(document.body.appendChild(document.createElement('div')));
    await act(async () => root?.render(tree('wide')));
    await act(async () => root?.render(tree('narrow')));
    expect(seen.at(0)).toBe('wide');
    expect(seen.at(-1)).toBe('narrow');
  });
});
