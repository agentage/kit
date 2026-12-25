// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createView, type Discovery, type Session } from '@agentage/shell-core';
import { DOC, Probe, fakeHost } from '@agentage/shell-core/test-support';
import { ShellApp } from '../shell-app.js';
import { hostSwitchOf } from './host-switch.js';
import { hostNameOf } from './host-title.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
type Jsdom = { reconfigure: (o: { url: string }) => void };
const at = (url: string) => (globalThis as unknown as { jsdom: Jsdom }).jsdom.reconfigure({ url });

const cloud = (host: string): Pick<Discovery, 'host' | 'kind'> => ({ host, kind: 'cloud' });
const PLATFORM = 'https://platform.agentage.io/memory/notes?x=1';
const HOSTS = ['platform', 'admin'];
const ADMIN = 'https://admin.agentage.io/marketplace-admin';

describe('hostSwitchOf', () => {
  it('an admin on platform: Platform selected, Admin at the root of the sibling host', () => {
    expect(hostSwitchOf(cloud('platform'), HOSTS, PLATFORM)).toEqual({
      current: 'platform',
      options: [
        { value: 'platform', label: 'Platform', href: 'https://platform.agentage.io/' },
        { value: 'admin', label: 'Admin', href: 'https://admin.agentage.io/' },
      ],
    });
  });

  it('an admin on admin: Admin selected; the port and protocol of the page stay', () => {
    expect(hostSwitchOf(cloud('admin'), HOSTS, ADMIN)?.current).toBe('admin');
    const lab = hostSwitchOf(cloud('admin'), HOSTS, 'http://admin.lab.test:4291/x');
    expect(lab?.options.map((o) => o.href)).toEqual([
      'http://platform.lab.test:4291/',
      'http://admin.lab.test:4291/',
    ]);
  });

  it('takes any names, in the order of the session', () => {
    const swap = hostSwitchOf(cloud('two'), ['one', 'two', 'three'], 'https://two.lab.test/x');
    expect(swap?.options.map((o) => o.href)).toEqual([
      'https://one.lab.test/',
      'https://two.lab.test/',
      'https://three.lab.test/',
    ]);
  });

  it('none with no hosts, on the daemon, on a host not in the list or with another host name', () => {
    expect(hostSwitchOf(cloud('platform'), undefined, PLATFORM)).toBeNull();
    expect(hostSwitchOf({ host: 'platform', kind: 'local' }, HOSTS, PLATFORM)).toBeNull();
    expect(hostSwitchOf({ host: 'platform' }, HOSTS, PLATFORM)).toBeNull();
    expect(hostSwitchOf(cloud('core'), HOSTS, 'https://core.agentage.io/')).toBeNull();
    expect(hostSwitchOf(cloud('test'), HOSTS, 'https://test.agentage.io/')).toBeNull();
    expect(hostSwitchOf(cloud('platform'), HOSTS, 'https://agentage.io/')).toBeNull();
    expect(hostSwitchOf(cloud('platform'), HOSTS, 'https://platform/')).toBeNull();
    expect(hostSwitchOf(null, HOSTS, PLATFORM)).toBeNull();
  });
});

describe('hostNameOf', () => {
  it.each(['platform', 'core'])('hides the badge of %s until the session settles', (host) => {
    const url = `https://${host}.agentage.io/`;
    const title = host.charAt(0).toUpperCase() + host.slice(1);
    const pending = hostNameOf(cloud(host), { state: 'pending' }, url);
    expect(pending).toEqual({ title, swap: null, pending: true });
    for (const state of ['in', 'out'] as const)
      expect(hostNameOf(cloud(host), { state }, url)).toEqual({ ...pending, pending: false });
  });

  it('names no daemon', () => {
    const local = { host: 'local', kind: 'local' };
    expect(hostNameOf(local, { state: 'pending' }, PLATFORM)).toBeNull();
  });
});

let root: Root | null = null;
const flush = () => act(async () => new Promise((done) => setTimeout(done, 0)));

const start = async (url: string, doc: Discovery, session: Session) => {
  at(url);
  const host = fakeHost(doc, session);
  host.modules.set('/app/probe/app-1.js', Probe);
  const div = document.createElement('div');
  document.body.append(div);
  root = createRoot(div);
  await act(async () =>
    root?.render(<ShellApp deps={host.deps} version="0.1.0" view={createView('web')} />)
  );
  await flush();
  await flush();
};

const inHead = () => document.querySelector('.lhost');
const switchOf = (el: Element | null) => el?.querySelector('[aria-label="Switch view"]');
const signed = (hosts?: unknown): Session => ({
  user: { id: 'u1', role: 'admin' },
  host: { kind: 'cloud' },
  ...(hosts !== undefined && { hosts: hosts as string[] }),
});

beforeEach(() => {
  window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as typeof window.matchMedia;
});
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
  at('http://localhost:3000/');
});

describe('the host switch right of the logo', () => {
  it('an admin on platform gets the select with Platform, in the nav head and the phone bar', async () => {
    const doc = { ...structuredClone(DOC), host: 'platform', kind: 'cloud' };
    await start('https://platform.agentage.io/probe', doc, signed(HOSTS));
    expect(switchOf(inHead())?.textContent).toContain('Platform');
    expect(switchOf(document.querySelector('.mh .brand'))?.textContent).toContain('Platform');
    expect(document.querySelector('.htitle')).toBeNull();
  });

  it('an admin on admin gets the select with Admin', async () => {
    const doc = { ...structuredClone(DOC), host: 'admin', kind: 'cloud' };
    await start('https://admin.agentage.io/probe', doc, signed(HOSTS));
    expect(switchOf(inHead())?.textContent).toContain('Admin');
  });

  it.each([
    ['no hosts', 'https://platform.agentage.io/probe', 'platform', 'cloud', undefined],
    ['a bad name', 'https://platform.agentage.io/probe', 'platform', 'cloud', ['platform', 'x.y/']],
    ['no list', 'https://platform.agentage.io/probe', 'platform', 'cloud', 'platform'],
    ['the daemon', 'http://localhost:3000/probe', 'local', 'local', HOSTS],
    ['a host not in the list', 'https://core.agentage.io/probe', 'core', 'cloud', HOSTS],
  ])('%s: the plain name', async (_, url, host, kind, hosts) => {
    const doc = { ...structuredClone(DOC), host, kind };
    await start(url, doc, signed(hosts));
    expect(document.querySelector('[aria-label="Switch view"]')).toBeNull();
    const badge = inHead()?.querySelector<HTMLElement>('.htitle');
    if (kind === 'local') return expect(badge).toBeNull();
    expect(badge?.textContent).toBe(host.charAt(0).toUpperCase() + host.slice(1));
    expect(badge?.style.visibility).toBe('');
  });
});
