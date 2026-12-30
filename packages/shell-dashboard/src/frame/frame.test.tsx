// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FrameProps } from './frame.js';
import { RoutedFrame } from '../test-support/routed-frame.js';
import { createRegionHost, createView } from '@agentage/shell-core';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

let root: Root | null = null;
const mount = async (over: Partial<FrameProps> = {}) => {
  const regions = createRegionHost();
  const props: FrameProps = {
    rows: [
      { id: 'probe', title: 'Probe', href: '/probe', icon: null, current: true },
      { id: 'fixture', title: 'Fixture', href: '/fixture', icon: null },
    ],
    account: { label: 'Alex Doe', initials: 'AD' },
    version: '0.1.0',
    title: 'Probe',
    tab: null,
    setTab: vi.fn(),
    regionRef: regions.ref,
    view: createView('web'),
    onNavigate: vi.fn(),
    children: <p>app</p>,
    ...over,
  };
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root?.render(<RoutedFrame {...props} />));
  return { el, props, regions };
};
const press = (key: string, init: KeyboardEventInit = {}, target: EventTarget = document) =>
  act(async () => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }));
  });

beforeEach(() => {
  localStorage.clear();
  document.documentElement.className = '';
  document.documentElement.removeAttribute('style');
  window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as typeof window.matchMedia;
});
afterEach(() => {
  history.replaceState(null, '', '/');
  act(() => root?.unmount());
  document.body.innerHTML = '';
  document.body.className = '';
});

describe('Frame', () => {
  it('renders the prototype regions and registers the app regions', async () => {
    const { el, regions } = await mount();
    for (const r of ['mobile-header', 'nav', 'account', 'main', 'bottom', 'side'])
      expect(el.querySelector(`[data-region="${r}"]`), r).not.toBeNull();
    for (const r of ['lead', 'side', 'nav', 'bottom'] as const)
      expect(regions.node(r), r).not.toBeNull();
    for (const r of ['actions', 'aside'])
      expect(el.querySelector(`[data-region="${r}"]`)).toBeNull();
    expect(el.querySelector('[data-region="account"]')?.textContent).toContain('shell 0.1.0');
    expect(el.querySelector('[aria-current="page"]')?.textContent).toBe('Probe');
  });

  it('no built-in app row: with no extension the left panel has Search and an empty Apps group', async () => {
    const { el } = await mount({ rows: [] });
    const rows = [...el.querySelectorAll('[data-shell-area="search"] > .row')];
    expect(rows.map((r) => r.querySelector('.lbl')?.textContent)).toEqual(['Search']);
    expect(el.querySelector('[data-shell-area="apps"] .gempty')?.textContent).toBe(
      'No extensions installed'
    );
    expect(el.querySelector('[data-shell-area="pinned"]')).toBeNull();
    expect(el.querySelector('[aria-label="Install extension"]')).toBeNull();
  });

  it('the command list goes to pinned rows first, as the left panel shows them', async () => {
    const rows = [
      { id: 'probe', title: 'Probe', href: '/probe', icon: null },
      { id: 'inbox', title: 'Inbox', href: '/inbox', icon: null, pinned: true },
    ];
    await mount({ rows });
    await press('k', { ctrlKey: true });
    const options = [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent);
    expect(options.slice(0, 2)).toEqual(['Go to Inbox', 'Go to Probe']);
  });

  it('pinned rows come first, in their own group above Apps', async () => {
    const rows = [
      { id: 'probe', title: 'Probe', href: '/probe', icon: null },
      { id: 'inbox', title: 'Inbox', href: '/inbox', icon: null, pinned: true },
    ];
    const { el } = await mount({ rows });
    const labels = (area: string) =>
      [...el.querySelectorAll(`[data-shell-area="${area}"] .lrow .lbl`)].map((l) => l.textContent);
    expect(labels('pinned')).toEqual(['Inbox']);
    expect(labels('apps')).toEqual(['Probe']);
    expect(el.querySelector('[data-shell-area="pinned"] .ghead')).toBeNull();
  });

  it('a nav row navigates without a page load', async () => {
    const { el, props } = await mount();
    await act(async () => el.querySelector<HTMLAnchorElement>('a[href="/fixture"]')?.click());
    expect(props.onNavigate).toHaveBeenCalledWith('/fixture');
  });

  it('hides and docks the nav, kept in storage and on <html>', async () => {
    const { el } = await mount();
    await act(async () =>
      el.querySelector<HTMLButtonElement>('[aria-label="Hide sidebar"]')?.click()
    );
    expect(document.documentElement.classList.contains('nh')).toBe(true);
    expect(localStorage.getItem('ag.navh')).toBe('1');
    await act(async () =>
      el.querySelector<HTMLButtonElement>('[aria-label="Show sidebar"]')?.click()
    );
    expect(document.documentElement.classList.contains('nh')).toBe(false);
  });

  it('on a phone the menu button opens the drawer and Escape closes it', async () => {
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as typeof window.matchMedia;
    const { el } = await mount();
    await act(async () =>
      el.querySelector<HTMLButtonElement>('[aria-label="Open navigation"]')?.click()
    );
    expect(document.body.classList.contains('drawer')).toBe(true);
    await press('Escape');
    expect(document.body.classList.contains('drawer')).toBe(false);
  });

  it('Ctrl+K opens the command list with one line per app and toggle sidebar', async () => {
    const { props } = await mount();
    await press('k', { ctrlKey: true });
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog?.getAttribute('aria-label')).toBe('Command list');
    const options = [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent);
    expect(options).toEqual(['Go to Probe', 'Go to Fixture', 'Open settings', 'Toggle sidebar']);
    await act(async () =>
      document.querySelectorAll<HTMLButtonElement>('[role="option"]')[1]?.click()
    );
    expect(props.onNavigate).toHaveBeenCalledWith('/fixture');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it('the nav splitter moves 16 px per arrow and stores the width', async () => {
    const { el } = await mount();
    const sep = el.querySelector<HTMLElement>('[aria-label="Resize sidebar"]')!;
    expect(sep.getAttribute('aria-valuenow')).toBe('300');
    await press('ArrowLeft', {}, sep);
    expect(sep.getAttribute('aria-valuenow')).toBe('284');
    expect(localStorage.getItem('ag.nav')).toBe('284');
    expect(document.documentElement.style.getPropertyValue('--nav-full')).toBe('284px');
    await press('End', {}, sep);
    expect(sep.getAttribute('aria-valuenow')).toBe('420');
    await press('Home', {}, sep);
    expect(sep.getAttribute('aria-valuenow')).toBe('232');
    await press('a', {}, sep);
    expect(sep.getAttribute('aria-valuenow')).toBe('232');
  });

  it('the right panel splitter grows to the left; drag follows the pointer', async () => {
    const setTab = vi.fn();
    history.replaceState(null, '', '/?tab=history');
    const slots = createRegionHost();
    slots.tabs.register('probe:history', { title: 'History' });
    const { el } = await mount({ setTab, slots });
    expect(el.querySelector('.app')?.classList.contains('r-open')).toBe(true);
    const sep = el.querySelector<HTMLElement>('[aria-label="Resize right panel"]')!;
    await press('ArrowLeft', { shiftKey: true }, sep);
    expect(sep.getAttribute('aria-valuenow')).toBe('504');
    // jsdom captures only its mouse pointer, id 1.
    const mouse = { bubbles: true, pointerId: 1 };
    await act(async () => {
      sep.dispatchEvent(new PointerEvent('pointerdown', { ...mouse, clientX: 900 }));
      sep.dispatchEvent(new PointerEvent('pointermove', { ...mouse, clientX: 880 }));
      sep.dispatchEvent(new PointerEvent('pointerup', mouse));
    });
    expect(sep.getAttribute('aria-valuenow')).toBe('524');
    expect(localStorage.getItem('ag.aside')).toBe('524');
    await act(async () => el.querySelector<HTMLButtonElement>('[aria-label="Expand"]')?.click());
    expect(el.querySelector('.app')?.classList.contains('r-full')).toBe(true);
    await act(async () =>
      el.querySelector<HTMLButtonElement>('[aria-label="Hide right panel"]')?.click()
    );
    expect(setTab).toHaveBeenLastCalledWith(null, true);
  });

  it('the bottom region shows only with a title; its bar and button toggle it, kept per app', async () => {
    const none = await mount();
    expect(none.el.querySelector<HTMLElement>('section.bottom')?.hidden).toBe(true);
    act(() => root?.unmount());
    const { el } = await mount({ bottom: { title: 'Log tail', count: 2 } });
    const bottom = el.querySelector<HTMLElement>('section.bottom')!;
    expect(bottom.hidden).toBe(false);
    expect(bottom.querySelector('.btitle')?.textContent).toBe('Log tail');
    expect(bottom.querySelector('.err')?.textContent).toBe('2');
    const btn = bottom.querySelector<HTMLButtonElement>('.bhead button')!;
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(bottom.querySelector('[role="separator"]')).toBeNull();
    await act(async () => bottom.querySelector<HTMLElement>('.bhead')?.click());
    expect(document.documentElement.classList.contains('bo')).toBe(true);
    expect(localStorage.getItem('ag.bot.open.probe')).toBe('1');
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    const sep = bottom.querySelector<HTMLElement>('[role="separator"]')!;
    await press('ArrowUp', {}, sep);
    expect(sep.getAttribute('aria-valuenow')).toBe('236');
    await act(async () => btn.click());
    expect(document.documentElement.classList.contains('bo')).toBe(false);
    expect(localStorage.getItem('ag.bot.open.probe')).toBe('0');
  });

  it('signed out on a cloud host, the account region is a Sign in link in the trigger box', async () => {
    const signIn = 'https://auth.agentage.io/sign-in?next=https%3A%2F%2Fh.test%2F';
    const { el } = await mount({ account: { label: null, initials: '?', signIn } });
    const link = el.querySelector<HTMLAnchorElement>('[data-region="account"] a.acct');
    expect(link?.href).toBe(signIn);
    expect(link?.textContent).toContain('Sign in');
    expect(link?.textContent).toContain('shell 0.1.0');
    expect(el.textContent).not.toContain('run agentage setup');
  });

  it('signed in, a signIn link is ignored', async () => {
    const { el } = await mount({ account: { label: 'Alex Doe', initials: 'AD', signIn: 'x' } });
    expect(el.querySelector('[data-region="account"] a')).toBeNull();
    expect(el.querySelector('.acct')?.textContent).toContain('Alex Doe');
  });

  it('signed out, the account names the setup command', async () => {
    const { el } = await mount({ account: { label: null, initials: '?' } });
    expect(el.querySelector('[data-region="account"]')?.textContent).toContain(
      'Not signed in, run agentage setup'
    );
  });
});
