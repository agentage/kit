// @vitest-environment jsdom
import { RoutedFrame } from '../test-support/routed-frame.js';
import { createRegionHost, type ShellRegions, createView } from '@agentage/shell-core';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FrameProps } from './frame.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const mount = async (slots: ShellRegions) => {
  const props: FrameProps = {
    rows: [{ id: 'factory', title: 'Factory', href: '/factory', icon: null, current: true }],
    account: { label: 'Alex Doe', initials: 'AD' },
    version: '0.1.0',
    title: 'Factory',
    tab: null,
    setTab: vi.fn(),
    regionRef: slots.ref,
    view: createView('web'),
    slots,
    onNavigate: vi.fn(),
    children: <p>app</p>,
  };
  const el = document.body.appendChild(document.createElement('div'));
  root = createRoot(el);
  await act(async () => root?.render(<RoutedFrame {...props} />));
  return el;
};
const dialogs = () => [...document.querySelectorAll('[role="dialog"]')];
const key = (k: string, ctrlKey = false) =>
  act(async () => void document.dispatchEvent(new KeyboardEvent('keydown', { key: k, ctrlKey })));
const tabs = () =>
  [...document.querySelectorAll('[role="tab"]')].map(
    (t) => `${t.getAttribute('aria-selected') === 'true' ? '*' : ''}${t.textContent}`
  );

afterEach(() => {
  history.replaceState(null, '', '/');
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

describe('Frame popups', () => {
  it('draws an app popup; Escape closes it and gives the focus back', async () => {
    const slots = createRegionHost();
    await mount(slots);
    slots.popups.register('factory:rename', { title: 'Rename', size: 'sm', onClose: vi.fn() });
    const back = document.body.appendChild(document.createElement('button'));
    back.focus();
    await act(async () => slots.popups.open('factory:rename'));
    expect(dialogs().map((d) => d.getAttribute('aria-label'))).toEqual(['Rename']);
    expect(document.querySelector('[data-api="<Popup>"]')).toBe(
      slots.popups.node('factory:rename')
    );
    await key('Escape');
    expect(dialogs()).toEqual([]);
    expect(document.activeElement).toBe(back);
  });

  it('Ctrl K over an app popup leaves one dialog: the command list', async () => {
    const slots = createRegionHost();
    await mount(slots);
    slots.popups.register('factory:rename', { title: 'Rename', size: 'sm', onClose: vi.fn() });
    await act(async () => slots.popups.open('factory:rename'));
    await key('k', true);
    expect(dialogs()).toHaveLength(1);
    expect(slots.popups.current()).toBe('shell:palette');
  });
});

describe('Frame typed tabs', () => {
  it('the same type and key focuses the open tab; another key adds one', async () => {
    const slots = createRegionHost();
    await mount(slots);
    await act(async () => void slots.tabs.register('factory:history', { title: 'History' }));
    const open = (k: string) =>
      act(async () => slots.tabs.openTab('factory', 'history', { key: k, title: k }));
    await open('a');
    await open('b');
    expect(tabs()).toEqual(['a', '*b']);
    await open('a');
    expect(tabs()).toEqual(['*a', 'b']);
    expect(document.querySelectorAll('[data-api="<PanelTab>"]')).toHaveLength(2);
    await act(async () => slots.tabs.closeTab('factory', 'history'));
    expect(tabs()).toEqual([]);
  });

  it('a type leaves the strip with its app and comes back with the active tab', async () => {
    const slots = createRegionHost();
    await mount(slots);
    const off = await act(async () => slots.tabs.register('factory:history', { title: 'History' }));
    await act(async () => slots.tabs.openTab('factory', 'history'));
    expect(tabs()).toEqual(['*History']);
    await act(async () => off());
    expect(tabs()).toEqual([]);
    await act(async () => void slots.tabs.register('factory:history', { title: 'History' }));
    expect(tabs()).toEqual(['*History']);
  });
});
