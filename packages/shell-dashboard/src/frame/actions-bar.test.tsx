// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ActionItem } from '@agentage/app';
import { ActionsBar, fitCount } from './actions-bar.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
});
const mount = async (items: ActionItem[]) => {
  const el = document.body.appendChild(document.createElement('div'));
  root = createRoot(el);
  await act(async () => root?.render(<ActionsBar items={items} title="Memory" />));
  return el;
};
const icon = <svg />;
const click = (el: Element | null | undefined) =>
  act(async () => (el as HTMLElement | null)?.click());

describe('fitCount', () => {
  it('keeps every pinned button while they fit, the "..." button included', () => {
    expect(fitCount(Infinity, 3, true)).toBe(3);
    expect(fitCount(3 * 32 + 28, 3, true)).toBe(3);
    expect(fitCount(3 * 32 - 4, 3, false)).toBe(3);
  });

  it('moves the last pinned buttons into "..." when the header is narrow', () => {
    expect(fitCount(3 * 32 - 5, 3, false)).toBe(1);
    expect(fitCount(100, 4, false)).toBe(2);
    expect(fitCount(60, 3, false)).toBe(1);
    expect(fitCount(20, 3, true)).toBe(0);
  });
});

describe('ActionsBar', () => {
  it('draws nothing with no items', async () => {
    const el = await mount([]);
    expect(el.querySelector('[data-api="setActions"]')).toBeNull();
  });

  it('pinned items with an icon are buttons named by the label; pressed sets aria-pressed', async () => {
    const onSelect = vi.fn();
    const el = await mount([
      { label: 'Details', icon, pinned: true, onSelect },
      { label: 'Star note', icon, pinned: true, pressed: true, onSelect },
      { label: 'No icon', pinned: true, onSelect },
      { label: 'Rename', onSelect },
    ]);
    const buttons = [...el.querySelectorAll('button')];
    expect(buttons.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Details',
      'Star note',
      'Memory, more',
    ]);
    expect(buttons[0]?.hasAttribute('aria-pressed')).toBe(false);
    expect(buttons[1]?.getAttribute('aria-pressed')).toBe('true');
    await click(buttons[0]);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it('"..." holds the unpinned items; a pressed one is a checkbox item', async () => {
    const rename = vi.fn();
    const el = await mount([
      { label: 'Rename', onSelect: rename },
      { label: 'Wrap', pressed: false, onSelect: vi.fn() },
      { label: 'Soon', disabled: true, onSelect: vi.fn() },
    ]);
    await click(el.querySelector('[aria-label="Memory, more"]'));
    const items = [...document.querySelectorAll('[role^="menuitem"]')];
    expect(items.map((i) => [i.getAttribute('role'), i.textContent])).toEqual([
      ['menuitem', 'Rename'],
      ['menuitemcheckbox', 'Wrap'],
      ['menuitem', 'Soon'],
    ]);
    expect(items[2]?.hasAttribute('disabled')).toBe(true);
    await click(items[0]);
    expect(rename).toHaveBeenCalledTimes(1);
  });

  it('a pinned item with href is a link with the label as its name', async () => {
    const el = await mount([
      { label: 'GitHub', icon, pinned: true, href: 'https://example.com/r' },
    ]);
    const a = el.querySelector<HTMLAnchorElement>('a[aria-label="GitHub"]');
    expect(a?.getAttribute('href')).toBe('https://example.com/r');
    expect(el.querySelector('button[aria-label="GitHub"]')).toBeNull();
  });

  it('a disabled link is a disabled button, not a live link', async () => {
    const el = await mount([
      { label: 'GitHub', icon, pinned: true, href: 'https://example.com/r', disabled: true },
    ]);
    expect(el.querySelector('a[aria-label="GitHub"]')).toBeNull();
    expect(el.querySelector('button[aria-label="GitHub"]')?.getAttribute('aria-disabled')).toBe(
      'true'
    );
  });
});
