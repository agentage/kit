// @vitest-environment jsdom
import { createRegionHost, createView } from '@agentage/shell-core';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FrameProps } from '../frame/frame.js';
import type { NavRow } from '../frame/frame.types.js';
import { RoutedFrame } from '../test-support/routed-frame.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const ACCOUNT: NavRow = {
  id: 'account',
  title: 'Account',
  href: '/account',
  icon: null,
  settings: { title: 'Account', href: '/account/settings' },
};
const mount = async (rows: NavRow[]) => {
  const slots = createRegionHost();
  const props: FrameProps = {
    rows,
    account: { label: 'Alex Doe', initials: 'AD' },
    version: '0.1.0',
    title: 'Home',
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
  await act(async () =>
    el.querySelector<HTMLButtonElement>('nav [aria-label="Settings"]')?.click()
  );
  return props;
};
const sections = () =>
  [...document.querySelectorAll('.snav nav button.row')].map((b) => b.textContent);
const frames = () => new Promise((done) => setTimeout(done, 40));

afterEach(() => {
  history.replaceState(null, '', '/');
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

describe('the settings dialog', () => {
  it('lists only the shell sections with no extension entry', async () => {
    await mount([]);
    expect(sections()).toEqual(['Appearance', 'Keyboard shortcuts', 'Hosts']);
    expect(document.querySelector('.snav [aria-current="page"]')?.textContent).toBe('Appearance');
    expect(document.querySelector('#sext')).toBeNull();
  });

  it('an extension entry closes the dialog, navigates and puts the focus in the page', async () => {
    const props = await mount([ACCOUNT, { id: 'logs', title: 'Logs', href: '/logs', icon: null }]);
    expect(sections()).toEqual(['Appearance', 'Keyboard shortcuts', 'Hosts', 'Account']);
    expect(document.querySelector('#sext')?.textContent).toBe('Extensions');
    const entry = [...document.querySelectorAll<HTMLButtonElement>('.snav button.row')].at(-1);
    await act(async () => entry?.click());
    await act(frames);
    expect(props.onNavigate).toHaveBeenCalledWith('/account/settings');
    expect(document.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement?.id).toBe('main');
  });

  it('the search filters the shell sections and the extension entries', async () => {
    await mount([ACCOUNT]);
    const input = document.querySelector<HTMLInputElement>('[aria-label="Search settings"]')!;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      set.call(input, 'acc');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(sections()).toEqual(['Account']);
  });
});
