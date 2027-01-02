// @vitest-environment jsdom
import { appRows, type SessionAccess } from '@agentage/shell-core';
import { DOC } from '@agentage/shell-core/test-support';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { initHost, kindHere, pickHost } from './frame/host-state.js';
import { NoAnswer, NoExtensions, NotFound, Removed, SwitchedOff } from './route/pages.js';
import { STUCK_MS, useStuck } from './route/use-stuck.js';
import { SignedOutBody } from './shell-page/signed-out-body.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const show = (ui: ReactElement) => {
  document.body.innerHTML = '<div id="t"></div>';
  root = createRoot(document.querySelector('#t')!);
  act(() => root?.render(ui));
};
// The text of each link and button that leads on or home: no new window, no copy button.
const ways = () =>
  [...document.querySelectorAll('a[href]:not([target]), button:not([aria-label])')].map(
    (e) => e.textContent
  );
const main = () => [...document.querySelectorAll('.sp-btn.main')].map((e) => e.textContent);

afterEach(() => {
  act(() => root?.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const START = 'Go to the start page';
const apps = appRows(DOC);
const app = apps[0]!;
const access = (kind: 'local' | 'cloud', signIn?: string, session: object | null = {}) =>
  ({ kind, signIn, session: session && { user: null, host: { kind } } }) as SessionAccess;
const body = (a: SessionAccess, desktop = false) => (
  <SignedOutBody access={a} desktop={desktop} site="https://main.example" />
);

describe('each page has a way on or home', () => {
  it.each<[string, ReactElement, string, string[]]>([
    ['welcome', <NoExtensions />, 'Reload', ['Reload']],
    ['no answer', <NoAnswer />, 'Try again', ['Try again']],
    ['not found, no apps', <NotFound path="/x" apps={[]} />, START, [START]],
    ['not found, apps', <NotFound path="/x" apps={apps} />, START, []],
    ['removed, no apps', <Removed title="X" apps={[]} />, START, [START]],
    ['removed, apps', <Removed title="X" apps={apps} manager={app} />, START, []],
    ['switched off', <SwitchedOff title="X" />, START, [START]],
    [
      'switched off, manager',
      <SwitchedOff title="X" manager={app} />,
      START,
      [`Turn it on in ${app.app.title}`],
    ],
    ['cloud', body(access('cloud', '/in')), 'Continue', ['Continue']],
    ['cloud, desktop', body(access('cloud', '/in'), true), 'Use Local in this window', ['Sign in']],
    ['failed', body(access('cloud', '/in', null)), 'Go to main.example', ['Try again']],
    [
      'failed, desktop',
      body(access('cloud', '/in', null), true),
      'Use Local in this window',
      ['Try again'],
    ],
  ])('%s', (_, ui, way, primary) => {
    show(ui);
    expect(ways()).toContain(way);
    expect(main()).toEqual(primary);
  });

  it.each([
    ['', 'Sign in with your browser', false],
    ['#sign-in=cancelled', 'Sign in with your browser', false],
    ['#sign-in=ended', 'Try again in your browser', true],
    ['#sign-in=failed', 'Try again in your browser', true],
  ])('the cloud sign-in of a new desktop, %s', async (hash, primary, password) => {
    const agent = vi.spyOn(navigator, 'userAgent', 'get');
    agent.mockReturnValue('x agentage-desktop/0.3.0');
    history.replaceState(null, '', `/memory${hash}`);
    const next = encodeURIComponent(`${location.origin}/memory${hash}`);
    show(body(access('cloud', `https://auth.example/sign-in?next=${next}`), true));
    expect(main()).toEqual([primary]);
    expect(document.querySelector('h1')?.textContent).toBe('Sign in to agentage Cloud');
    const button = document.querySelector<HTMLElement>('a[data-sign-in]')!;
    expect(button.getAttribute('href')).toBe('/shell/sign-in');
    expect(ways()).toContain('Use Local in this window');
    const link = [...document.querySelectorAll('a')].find((a) => a.text.includes('password'));
    expect(!!link).toBe(password);
    if (link) expect(new URL(link.href).searchParams.get('next')).not.toContain('#');
    vi.useFakeTimers();
    act(() => (button.click(), void vi.advanceTimersByTime(60 * 60_000)));
    expect(ways()).toEqual(['Open it again', 'Cancel']);
    act(() => {
      document.querySelector<HTMLElement>('a[href$="?do=cancel"]')?.click();
      vi.advanceTimersByTime(0);
    });
    expect(main()).toEqual(['Sign in with your browser']);
    expect(document.querySelector('[role="alert"], [role="status"]')).toBeNull();
    history.replaceState(null, '', '/');
    agent.mockRestore();
  });

  it('the start page link moves in the page', () => {
    history.replaceState(null, '', '/x');
    show(<NotFound path="/x" apps={[]} />);
    act(() => document.querySelector<HTMLElement>('a[href="/"]')?.click());
    expect(location.pathname).toBe('/');
  });
});

it('a cloud host that gave no session can still change to Local', () => {
  expect(kindHere()).toBe('local');
  vi.stubGlobal('location', { hostname: 'platform.example' });
  const pick = vi.fn();
  initHost(null, pick);
  pickHost('local');
  expect(pick).toHaveBeenCalledWith('local');
});

it('a wait is stuck only after its time, and ends with the answer', () => {
  vi.useFakeTimers();
  const Probe = ({ waiting }: { waiting: boolean }) => <p>{String(useStuck(waiting))}</p>;
  const text = () => document.querySelector('p')?.textContent;
  show(<Probe waiting />);
  act(() => vi.advanceTimersByTime(STUCK_MS - 1));
  expect(text()).toBe('false');
  act(() => vi.advanceTimersByTime(1));
  expect(text()).toBe('true');
  act(() => root?.render(<Probe waiting={false} />));
  expect(text()).toBe('false');
});
