// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppGroup } from './app-group.js';
import type { AppOrder, NavRow } from './frame.types.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => (document.body.innerHTML = ''));

const rows: NavRow[] = ['a', 'b', 'c'].map((id) => ({
  id,
  title: id.toUpperCase(),
  href: `/${id}`,
  icon: null,
}));

const mount = async (order: AppOrder) => {
  const el = document.body.appendChild(document.createElement('div'));
  await act(async () =>
    createRoot(el).render(
      <AppGroup
        rows={rows}
        order={order}
        appRow={(r, drag) => (
          <div key={r.id} className="lrow" {...drag}>
            <button className="grip" aria-label={`Move ${r.title}`} />
          </div>
        )}
      />
    )
  );
  return el;
};

const key = (el: Element, k: string, altKey = true) =>
  act(
    async () =>
      void el.dispatchEvent(new KeyboardEvent('keydown', { key: k, altKey, bubbles: true }))
  );

describe('the apps group order', () => {
  it('Alt with Down moves a row one place down', async () => {
    const set = vi.fn();
    const el = await mount({ reordered: false, set });
    await key(el.querySelector('[aria-label="Move A"]')!, 'ArrowDown');
    expect(set).toHaveBeenCalledWith(['b', 'a', 'c']);
  });

  it('offers Reset order in a menu only when the order is not the default', async () => {
    const set = vi.fn();
    const el = await mount({ reordered: false, set });
    expect(el.querySelector('[aria-label="Apps options"]')).toBeNull();
    const on = await mount({ reordered: true, set });
    await act(async () => on.querySelector<HTMLElement>('[aria-label="Apps options"]')?.click());
    const item = document.body.querySelector<HTMLElement>('[role="menuitem"]');
    expect(item?.textContent).toBe('Reset order');
    await act(async () => item?.click());
    expect(set).toHaveBeenCalledWith([]);
  });
});
