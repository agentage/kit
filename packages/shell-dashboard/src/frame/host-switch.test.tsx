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
const ADMIN = 'https://admin.agentage.io/marketplace-admin';

describe('hostSwitchOf', () => {
  it('an admin on platform: Platform selected, Admin at the root of the sibling host', () => {
    expect(hostSwitchOf(cloud('platform'), 'admin', PLATFORM)).toEqual({
      current: 'platform',
      options: [
        { value: 'platform', label: 'Platform', href: 'https://platform.agentage.io/' },
        { value: 'admin', label: 'Admin', href: 'https://admin.agentage.io/' },
      ],
    });
  });

  it('an admin on admin: Admin selected; the port and protocol of the page stay', () => {
    expect(hostSwitchOf(cloud('admin'), 'admin', ADMIN)?.current).toBe('admin');
    const lab = hostSwitchOf(cloud('admin'), 'admin', 'http://admin.lab.test:4291/x');
    expect(lab?.options.map((o) => o.href)).toEqual([
      'http://platform.lab.test:4291/',
      'http://admin.lab.test:4291/',
    ]);
  });

  it('none for another role, no role, the daemon, other hosts or a host name that does not match', () => {
    expect(hostSwitchOf(cloud('platform'), 'user', PLATFORM)).toBeNull();
    expect(hostSwitchOf(cloud('platform'), undefined, PLATFORM)).toBeNull();
    expect(hostSwitchOf({ host: 'platform', kind: 'local' }, 'admin', PLATFORM)).toBeNull();
    expect(hostSwitchOf({ host: 'platform' }, 'admin', PLATFORM)).toBeNull();
    expect(hostSwitchOf(cloud('core'), 'admin', 'https://core.agentage.io/')).toBeNull();
    expect(hostSwitchOf(cloud('test'), 'admin', 'https://test.agentage.io/')).toBeNull();
    expect(hostSwitchOf(cloud('platform'), 'admin', 'https://agentage.io/')).toBeNull();
    expect(hostSwitchOf(cloud('platform'), 'admin', 'https://platform/')).toBeNull();
    expect(hostSwitchOf(null, 'admin', PLATFORM)).toBeNull();
  });
});

describe('hostNameOf', () => {
  it('holds the badge box hidden until the session settles, only on the two hosts', () => {
    expect(hostNameOf(cloud('platform'), null, PLATFORM)).toMatchObject({ pending: true });
    expect(hostNameOf(cloud('platform'), { user: null }, PLATFORM)).toMatchObject({
      title: 'Platform',
      swap: null,
      pending: false,
    });
    expect(hostNameOf(cloud('core'), null, 'https://core.agentage.io/')?.pending).toBe(false);
    expect(hostNameOf({ host: 'local', kind: 'local' }, null, PLATFORM)).toBeNull();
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
const signed = (role?: string): Session => ({
  user: { id: 'u1', ...(role && { role }) },
  host: { kind: 'cloud' },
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
    await start('https://platform.agentage.io/probe', doc, signed('admin'));
    expect(switchOf(inHead())?.textContent).toContain('Platform');
    expect(switchOf(document.querySelector('.mh .brand'))?.textContent).toContain('Platform');
    expect(document.querySelector('.htitle')).toBeNull();
  });

  it('an admin on admin gets the select with Admin', async () => {
    const doc = { ...structuredClone(DOC), host: 'admin', kind: 'cloud' };
    await start('https://admin.agentage.io/probe', doc, signed('admin'));
    expect(switchOf(inHead())?.textContent).toContain('Admin');
  });

  it.each([
    ['a user', 'https://platform.agentage.io/probe', 'platform', 'cloud', 'user'],
    ['no role', 'https://platform.agentage.io/probe', 'platform', 'cloud', undefined],
    ['the daemon', 'http://localhost:3000/probe', 'local', 'local', 'admin'],
    ['core', 'https://core.agentage.io/probe', 'core', 'cloud', 'admin'],
    ['test', 'https://test.agentage.io/probe', 'test', 'cloud', 'admin'],
  ])('%s sees the plain name', async (_, url, host, kind, role) => {
    const doc = { ...structuredClone(DOC), host, kind };
    await start(url, doc, signed(role));
    expect(document.querySelector('[aria-label="Switch view"]')).toBeNull();
    const badge = inHead()?.querySelector<HTMLElement>('.htitle');
    if (kind === 'local') return expect(badge).toBeNull();
    expect(badge?.textContent).toBe(host.charAt(0).toUpperCase() + host.slice(1));
    expect(badge?.style.visibility).toBe('');
  });
});
