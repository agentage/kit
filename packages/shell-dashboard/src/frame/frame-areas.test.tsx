// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRegionHost } from '@agentage/shell-core';
import { Frame, type FrameProps } from './frame.js';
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
    asideKey: null,
    onAside: () => undefined,
    regionRef: regions.ref,
    onNavigate: vi.fn(),
    children: <p>app</p>,
    ...over,
  };
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () => root?.render(<Frame {...props} />));
  return el;
};
const names = (el: Element) =>
  [...el.querySelectorAll<HTMLElement>('[data-shell-area], [data-api], [data-region]')]
    .filter((b) => !['nav', 'account', 'mobile-header'].includes(b.dataset.region ?? ''))
    .map(labelOf);

afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

describe('Frame areas', () => {
  it('names each area once, panel by panel, in the visual order', async () => {
    const el = await mount({ section: { title: 'Recent', items: [] }, menu: [] });
    expect(names(el)).toEqual([
      'shell: host',
      'shell: history',
      'shell: nav',
      'shell: apps',
      'api: setNavSection',
      'shell: account',
      'region: lead (empty)',
      'shell: title',
      'region: actions (empty)',
      'shell: tools',
      'shell: window',
      'region: side (empty)',
      'region: main',
      'api: setBottomBar',
      'region: bottom (empty)',
      'shell: tabs',
      'shell: panel',
      'shell: window',
      'region: aside (empty)',
    ]);
  });

  it('one nav box holds Search, Inbox and the shell rows; Inbox is shell code, not a region', async () => {
    const el = await mount({ unread: 2 });
    const rows = [...el.querySelectorAll('[data-shell-area="nav"] > .row')];
    expect(rows.map((r) => r.querySelector('.lbl')?.textContent)).toEqual([
      'Search',
      'Inbox',
      'Automations',
    ]);
    expect(el.querySelector('button.inbox .pill')?.textContent).toBe('2 unread');
    expect(el.querySelector('[data-region="notices"]')).toBeNull();
  });
});
