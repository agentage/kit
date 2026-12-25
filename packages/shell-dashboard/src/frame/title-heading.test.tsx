// @vitest-environment jsdom
import { createRegionHost, createView } from '@agentage/shell-core';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FrameProps } from './frame.js';
import { RoutedFrame } from '../test-support/routed-frame.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const mount = async (over: Partial<FrameProps> = {}) => {
  const slots = createRegionHost();
  slots.tabs.register('memory:history', { title: 'History' });
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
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
  await act(async () => root?.render(<RoutedFrame {...props} />));
  return el;
};
const headings = (el: Element) => [...el.querySelectorAll('h1')].map((h) => h.textContent);
const pages = (current: boolean) => [
  { title: 'Files', href: '/memory', current },
  { title: 'Activity', href: '/memory/activity' },
];
const width = window.innerWidth;

beforeEach(() => {
  localStorage.clear();
  window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as typeof window.matchMedia;
});
afterEach(() => {
  history.replaceState(null, '', '/');
  act(() => root?.unmount());
  document.body.innerHTML = '';
  window.innerWidth = width;
});

describe('the h1 of the shell', () => {
  it.each<[string, Partial<FrameProps>, string]>([
    ['no pages: the app title', {}, 'Memory'],
    ['a current page: its title', { pages: pages(true) }, 'Files'],
    ['pages with none current: the app title', { pages: pages(false) }, 'Memory'],
    ['a bare shell page', { bare: true, shellPage: 'welcome', title: 'Welcome' }, 'Welcome'],
    ['signed out', { access: 'out', bare: true, title: 'Sign in' }, 'Sign in'],
  ])('is exactly one, %s', async (_name, over, text) => {
    const el = await mount(over);
    expect(headings(el)).toEqual([text]);
    expect(el.querySelector('h1')?.getAttribute('data-shell-area')).toBe('title');
  });

  it('with pages it wraps the menu button and is named by the title alone', async () => {
    const h1 = (await mount({ pages: pages(true) })).querySelector('h1')!;
    expect(h1.getAttribute('aria-label')).toBe('Files');
    expect(h1.querySelector('button')?.getAttribute('aria-label')).toBe('Files, pages');
  });

  it('stays with a hidden sidebar and on a phone', async () => {
    window.innerWidth = 390;
    localStorage.setItem('ag.navh', '1');
    expect(headings(await mount())).toEqual(['Memory']);
  });

  it.each([
    [1280, ['Files']],
    [390, []],
  ])('the full right panel at %i px: headings outside the center', async (w, outside) => {
    window.innerWidth = w;
    history.replaceState(null, '', '/?tab=history');
    const el = await mount({ pages: pages(true) });
    await act(async () => el.querySelector<HTMLButtonElement>('[aria-label="Expand"]')?.click());
    expect(el.querySelector('.app')?.classList.contains('r-full')).toBe(true);
    el.querySelector('.center')?.remove();
    expect(headings(el)).toEqual(outside);
  });
});
