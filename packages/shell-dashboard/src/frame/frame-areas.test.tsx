// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RoutedFrame } from '../test-support/routed-frame.js';
import { createRegionHost } from '@agentage/shell-core';
import type { FrameProps } from './frame.js';
import { labelOf } from './regions-labels.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const mount = async (over: Partial<FrameProps> = {}) => {
  const regions = createRegionHost();
  const props: FrameProps = {
    rows: [{ id: 'factory', title: 'Factory', href: '/factory', icon: null, current: true }],
    account: { label: 'Alex Doe', initials: 'AD' },
    version: '0.1.0',
    title: 'Factory',
    tab: null,
    setTab: vi.fn(),
    regionRef: regions.ref,
    onNavigate: vi.fn(),
    children: <p>app</p>,
    ...over,
  };
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root?.render(<RoutedFrame {...props} />));
  return el;
};
const names = (el: Element) =>
  [...el.querySelectorAll<HTMLElement>('[data-shell-area], [data-api], [data-region]')]
    .filter((b) => !['account', 'mobile-header'].includes(b.dataset.region ?? ''))
    .map(labelOf);

afterEach(() => {
  history.replaceState(null, '', '/');
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

describe('Frame areas', () => {
  it('names each area once, panel by panel, in the visual order', async () => {
    const actions = [{ label: 'Copy path', onSelect: () => undefined }];
    const el = await mount({ actions, bottom: { title: 'Log' } });
    expect(names(el)).toEqual([
      'shell: host',
      'shell: history',
      'shell: nav',
      'shell: apps',
      'region: nav (empty)',
      'shell: account',
      'shell: side pane',
      'region: lead (empty)',
      'shell: title',
      'api: setActions',
      'shell: tools',
      'shell: window',
      'region: side (empty)',
      'region: main',
      'region: bottom',
      'shell: tabs',
      'shell: panel',
      'shell: window',
    ]);
  });

  it('one nav box holds Search, Inbox and the shell rows; Inbox is shell code, not a region', async () => {
    const el = await mount({ unread: 2 });
    const rows = [...el.querySelectorAll('[data-shell-area="nav"] > .row')];
    expect(rows.map((r) => r.querySelector('.lbl')?.textContent)).toEqual([
      'Search',
      'Inbox',
      'Automations',
      'Extensions market',
    ]);
    expect(el.querySelector('button.inbox .pill')?.textContent).toBe('2 unread');
    expect(el.querySelector('[data-region="notices"]')).toBeNull();
  });
});
