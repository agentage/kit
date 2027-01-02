// @vitest-environment jsdom
import { createView, type Session } from '@agentage/shell-core';
import { DOC, fakeHost } from '@agentage/shell-core/test-support';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sessionKindOf } from './frame/host-state.js';
import { ShellApp } from './shell-app.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const USER = { id: 'u1', email: 'lab@example.test', name: 'Alex Doe' };
let root: Root | null = null;
const flush = () => act(async () => new Promise((done) => setTimeout(done, 0)));

const start = async (session: Session, platform: 'web' | 'desktop' = 'web') => {
  const host = fakeHost(structuredClone(DOC), session);
  const div = document.body.appendChild(document.createElement('div'));
  root = createRoot(div);
  const view = createView(platform);
  await act(async () => root?.render(<ShellApp deps={host.deps} version="0.1.0" view={view} />));
  await flush();
  await flush();
  return div;
};
const kindsIn = (scope: Element) => [...scope.querySelectorAll('.skind')].map((e) => e.textContent);

beforeEach(() => {
  history.replaceState(null, '', '/');
  window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as typeof window.matchMedia;
});
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

it('names the session from the host kind only; hybrid is served as local', () => {
  expect(sessionKindOf('local')).toBe('Local');
  expect(sessionKindOf('cloud')).toBe('Cloud');
  expect(sessionKindOf('hybrid')).toBe('Local');
  expect(sessionKindOf(null)).toBeNull();
});

describe.each([
  ['local', 'Local'],
  ['cloud', 'Cloud'],
])('a %s host', (kind, name) => {
  const signedIn: Session = { user: USER, host: { kind } };

  it('signed in: the account, its menu and the phone avatar name the session', async () => {
    const div = await start({ ...signedIn, signOut: '/shell/sign-out' });
    const account = div.querySelector('nav .acct')!;
    expect(kindsIn(account)).toEqual([`${name} session`]);
    const phone = div.querySelector<HTMLElement>('[data-region="mobile-header"] button.av')!;
    expect(phone.title).toBe(`Alex Doe, ${name} session`);
    await act(async () => (account as HTMLElement).click());
    expect(kindsIn(document.querySelector('.aphead')!)).toEqual([`${name} session`]);
    await act(async () => phone.click());
    const rows = [...document.querySelectorAll('[data-slot="menu-row"]')];
    expect(rows.map((r) => r.textContent)).toContain(`${name} session`);
  });

  it('signed in with no sign-out: the plain account names it too', async () => {
    const div = await start(signedIn);
    const account = div.querySelector<HTMLElement>('nav div.acct')!;
    expect(kindsIn(account)).toEqual([`${name} session`]);
  });
});

it('an unknown host kind shows no label', async () => {
  const div = await start({ user: USER, host: { kind: 'elsewhere' } });
  expect(kindsIn(div)).toEqual([]);
});

describe('signed out: the page names the session it asks for', () => {
  const out = (kind: string): Session => ({ user: null, host: { kind }, signIn: '/shell/sign-in' });

  it.each([
    ['local', 'web', 'Sign in from a terminal', 'You sign in to Local'],
    ['local', 'desktop', 'Sign in to this computer (Local)', 'on your computer'],
    ['cloud', 'web', 'Sign in to agentage Cloud', 'your agentage account'],
    ['cloud', 'desktop', 'Sign in to agentage Cloud', 'your agentage account'],
  ] as const)('%s host, %s', async (kind, platform, title, text) => {
    const div = await start(out(kind), platform);
    expect(div.querySelector('h1')?.textContent).toBe(title);
    expect(div.querySelector('main')?.textContent).toContain(text);
    expect(kindsIn(div)).toEqual([]);
  });
});
