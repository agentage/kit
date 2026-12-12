// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FrameProps } from './frame.js';
import { RoutedFrame } from '../test-support/routed-frame.js';
import { createRegionHost, createView } from '@agentage/shell-core';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const mount = async (over: Partial<FrameProps> = {}) => {
  const slots = createRegionHost();
  slots.tabs.register('memory:history', { title: 'History' });
  const props: FrameProps = {
    rows: [{ id: 'memory', title: 'Memory', href: '/memory', icon: null, current: true }],
    account: { label: 'Alex Doe', initials: 'AD' },
    version: '0.1.0',
    title: 'Memory',
    tab: null,
    setTab: vi.fn(),
    regionRef: slots.ref,
    view: createView('web'),
    slots,
    onNavigate: vi.fn(),
    children: <p>app</p>,
    ...over,
  };
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root?.render(<RoutedFrame {...props} />));
  return { el, props };
};
const press = (key: string, init: KeyboardEventInit = {}, target: EventTarget = document) =>
  act(async () => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init }));
  });
const click = (el: Element | null | undefined) =>
  act(async () => (el as HTMLElement | null)?.click());
const menuItems = () =>
  [...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent);

beforeEach(() => {
  localStorage.clear();
  document.documentElement.className = '';
  window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as typeof window.matchMedia;
});
afterEach(() => {
  history.replaceState(null, '', '/');
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

describe('Frame slots', () => {
  it('the title is plain text with no pages; with pages it opens a page menu', async () => {
    const { el } = await mount();
    expect(el.querySelector('span.ttl')?.textContent).toBe('Memory');
    act(() => root?.unmount());
    const pages = [
      { title: 'Files', href: '/memory', current: true },
      { title: 'Activity', href: '/memory/activity' },
    ];
    const m = await mount({ pages });
    const ttl = m.el.querySelector<HTMLButtonElement>('button.ttl')!;
    expect(ttl.getAttribute('aria-expanded')).toBe('false');
    await click(ttl);
    expect(ttl.getAttribute('aria-expanded')).toBe('true');
    expect(menuItems()).toEqual(['Files', 'Activity']);
    await click(document.querySelectorAll('[role="menuitem"]')[1]);
    expect(m.props.onNavigate).toHaveBeenCalledWith('/memory/activity');
  });

  it('the lead slot sits left of the title, after the side pane toggle', async () => {
    const { el } = await mount();
    const kids = [...el.querySelector('.chead .lgrp')!.children];
    const at = (sel: string) => kids.findIndex((k) => k.matches(sel));
    expect(at('.sidetog')).toBeLessThan(at('[data-region="lead"]'));
    expect(at('[data-region="lead"]')).toBeLessThan(
      at('.ttl, .tmore, .ttl-wrap, [data-shell-area="title"]')
    );
  });

  it('closing the last tab of the right panel closes it and clears the tab key', async () => {
    const setTab = vi.fn();
    history.replaceState(null, '', '/?tab=history');
    const { el } = await mount({ setTab });
    expect(el.querySelector('.app')?.classList.contains('r-open')).toBe(true);
    await click(el.querySelector('.tab[aria-selected="true"] .tabx'));
    expect(el.querySelector('.app')?.classList.contains('r-open')).toBe(false);
    expect(setTab).toHaveBeenLastCalledWith(null, true);
  });

  it('the account popover has Sign out only; with no sign-out the account is plain text', async () => {
    const onSignOut = vi.fn();
    const m = await mount({ account: { label: 'Alex Doe', initials: 'AD', onSignOut } });
    await click(m.el.querySelector('nav .acct'));
    const items = [...document.querySelectorAll('.apop [role="menuitem"]')];
    expect(items.map((i) => i.textContent)).toEqual(['Sign out']);
    await click(items.at(-1));
    expect(onSignOut).toHaveBeenCalled();
    act(() => root?.unmount());
    const bare = await mount();
    expect(bare.el.querySelector('nav button.acct')).toBeNull();
    expect(bare.el.querySelector('nav div.acct')?.textContent).toContain('Alex Doe');
  });

  it('the mobile avatar is a button that opens the account menu', async () => {
    const { el } = await mount();
    const av = el.querySelector<HTMLButtonElement>('[data-region="mobile-header"] button.av')!;
    expect(av.getAttribute('aria-label')).toBe(`${av.textContent}, Account menu`);
    await click(av);
    expect(menuItems()).toContain('Command list');
  });

  it('the command list adds Toggle right panel with a tab type and Toggle bottom panel with a bottom region', async () => {
    await mount({ bottom: { title: 'Activity' } });
    await press('k', { ctrlKey: true });
    const options = [...document.querySelectorAll('[role="option"]')].map((o) => o.textContent);
    expect(options).toEqual([
      'Go to Memory',
      'Open settings',
      'Toggle sidebar',
      'Toggle right panel',
      'Toggle bottom panel',
    ]);
    await click(document.querySelectorAll('[role="option"]')[4]);
    expect(document.documentElement.classList.contains('bo')).toBe(true);
  });

  it('the "..." button shows only with menu items; a pick runs onSelect and closes the menu', async () => {
    const none = await mount();
    expect(none.el.querySelector('[aria-label="Memory, more"]')).toBeNull();
    act(() => root?.unmount());
    const onSelect = vi.fn();
    const actions = [
      { label: 'Copy path', onSelect },
      { label: 'Soon', disabled: true, onSelect },
    ];
    const m = await mount({ actions });
    await click(m.el.querySelector('[aria-label="Memory, more"]'));
    expect(menuItems()).toEqual(['Copy path', 'Soon']);
    await click(document.querySelectorAll('[role="menuitem"]')[1]);
    expect(onSelect).not.toHaveBeenCalled();
    await click(document.querySelectorAll('[role="menuitem"]')[0]);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(menuItems()).toEqual([]);
  });
});
