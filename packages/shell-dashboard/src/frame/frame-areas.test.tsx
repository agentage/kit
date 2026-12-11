// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RoutedFrame } from '../test-support/routed-frame.js';
import { createRegionHost, createView } from '@agentage/shell-core';
import type { FrameProps } from './frame.js';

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
    view: createView('web'),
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
// The name of an area box: its data attribute, and `(empty)` for a region with no content.
const labelOf = (el: HTMLElement): string => {
  const { region, api, shellArea } = el.dataset;
  const empty = region === 'bottom' ? el.hidden : !el.childNodes.length;
  if (region) return `region: ${region}${empty ? ' (empty)' : ''}`;
  return api ? `api: ${api}` : `shell: ${shellArea}`;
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
      'shell: search',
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

  it('the search box holds Search only; the shell has no Inbox and no shell rows', async () => {
    const el = await mount();
    const rows = [...el.querySelectorAll('[data-shell-area="search"] > .row')];
    expect(rows.map((r) => r.querySelector('.lbl')?.textContent)).toEqual(['Search']);
    expect(el.querySelector('[data-shell-area="nav"]')).toBeNull();
    expect(el.querySelector('[data-region="notices"]')).toBeNull();
  });

  it('the host select shows on the desktop platform only, with the session host kind', async () => {
    const select = (el: Element) => el.querySelector('[data-shell-area="host"] .hostbtn');
    expect(select(await mount())).toBeNull();
    act(() => root?.unmount());
    const desk = await mount({ view: createView('desktop'), hostKind: 'hybrid' });
    expect(select(desk)?.getAttribute('aria-label')).toBe('Host: Hybrid');
  });
});
