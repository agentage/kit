// @vitest-environment jsdom
import { createRegionHost, createView } from '@agentage/shell-core';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RoutedFrame } from '../test-support/routed-frame.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const mount = async (types: string[]) => {
  const slots = createRegionHost();
  for (const t of types) slots.tabs.register(`memory:${t.toLowerCase()}`, { title: t });
  const el = document.createElement('div');
  document.body.append(el);
  root = createRoot(el);
  await act(async () =>
    root?.render(
      <RoutedFrame
        rows={[{ id: 'memory', title: 'Memory', href: '/memory', icon: null, current: true }]}
        account={{ label: 'Alex Doe', initials: 'AD' }}
        version="0.1.0"
        title="Memory"
        tab={null}
        setTab={vi.fn()}
        regionRef={slots.ref}
        view={createView('web')}
        slots={slots}
        onNavigate={vi.fn()}
      >
        <p>app</p>
      </RoutedFrame>
    )
  );
  const open = (type: string, key?: string) =>
    act(async () => slots.tabs.openTab('memory', type, { key }));
  return { el, open };
};
const find = (el: Element, label: string) =>
  el.querySelector<HTMLButtonElement>(`.rtabs [aria-label="${label}"]`);
const click = (el: Element | null) => act(async () => (el as HTMLElement | null)?.click());
const frames = () =>
  act(
    () => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())))
  );

beforeEach(() => {
  localStorage.clear();
  window.matchMedia = vi.fn().mockReturnValue({ matches: false }) as typeof window.matchMedia;
});
afterEach(() => {
  history.replaceState(null, '', '/');
  act(() => root?.unmount());
  document.body.innerHTML = '';
});

describe('the "+" of the right panel', () => {
  it('one type: no "+" while its tab is open', async () => {
    const { el, open } = await mount(['Details']);
    await open('details');
    expect(el.querySelector('.tab')?.textContent).toBe('Details');
    expect(find(el, 'Open Details')).toBeNull();
    expect(find(el, 'New tab')).toBeNull();
  });

  it('one type, its tab closed: "+" opens it with no menu and focus moves to the tab', async () => {
    const { el, open } = await mount(['Details']);
    await open('details', 'a');
    await click(find(el, 'Open Details'));
    await frames();
    expect(document.querySelector('[role="menu"]')).toBeNull();
    expect(el.querySelectorAll('.tab')).toHaveLength(2);
    expect(find(el, 'Open Details')).toBeNull();
    expect(document.activeElement?.getAttribute('aria-selected')).toBe('true');
  });

  it('two types: "+" stays New tab with a menu of both', async () => {
    const { el, open } = await mount(['Details', 'Ask']);
    await open('details');
    await click(find(el, 'New tab'));
    const items = [...document.querySelectorAll('[role="menuitem"]')].map((m) => m.textContent);
    expect(items).toEqual(['Details', 'Ask']);
  });

  it('no type: no "+"', async () => {
    const { el } = await mount([]);
    expect(find(el, 'New tab')).toBeNull();
  });
});
