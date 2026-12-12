// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NavRow } from './frame.types.js';
import { AppRow, useAppsOpen } from './app-rows.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
  localStorage.clear();
});
const items = [
  { title: 'Files', href: '/memory', current: true },
  { title: 'Graph', href: '/memory/graph' },
];
const Rows = ({ rows, go }: { rows: NavRow[]; go: () => void }) => {
  const open = useAppsOpen();
  return (
    <>
      {rows.map((r) => (
        <AppRow key={r.id} row={r} go={go} open={open.isOpen(r)} onOpen={(on) => open.set(r, on)} />
      ))}
    </>
  );
};
const mount = async (rows: NavRow[]) => {
  const el = document.body.appendChild(document.createElement('div'));
  root = createRoot(el);
  await act(async () => root?.render(<Rows rows={rows} go={vi.fn()} />));
  return el;
};
const MEMORY: NavRow = {
  id: 'memory',
  title: 'Memory',
  href: '/memory',
  icon: null,
  current: true,
  items,
};
const FACTORY: NavRow = {
  id: 'factory',
  title: 'Factory',
  href: '/factory',
  icon: null,
  items: [{ title: 'Runs', href: '/factory/runs' }],
};
const GROUPED: NavRow = {
  id: 'docs',
  title: 'Docs',
  href: '/docs',
  icon: null,
  current: true,
  items: [
    { title: 'Overview', href: '/docs' },
    {
      title: 'Guides',
      href: '',
      group: [
        { title: 'Start', href: '/docs/start', current: true },
        { title: 'Deploy', href: '/docs/deploy' },
      ],
    },
  ],
};
const LOGS: NavRow = { id: 'logs', title: 'Logs', href: '/logs', icon: null };
const titles = (el: Element) => [...el.querySelectorAll('a.row')].map((a) => a.textContent);
const link = (el: Element, t: string) =>
  [...el.querySelectorAll<HTMLAnchorElement>('a.row')].find((a) => a.textContent === t)!;
const key = (a: Element, k: string) =>
  act(async () => void a.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true })));

describe('app rows', () => {
  it('the current app shows its items, others stay closed; a row with none has no chevron', async () => {
    const el = await mount([MEMORY, FACTORY, LOGS]);
    expect(titles(el)).toEqual(['Memory', 'Files', 'Graph', 'Factory', 'Logs']);
    expect(link(el, 'Memory').getAttribute('aria-expanded')).toBe('true');
    expect(link(el, 'Factory').getAttribute('aria-expanded')).toBe('false');
    expect(link(el, 'Logs').hasAttribute('aria-expanded')).toBe(false);
    expect(el.querySelectorAll('.achev')).toHaveLength(2);
    expect(link(el, 'Files').getAttribute('aria-current')).toBe('page');
    expect(link(el, 'Memory').hasAttribute('aria-current')).toBe(false);
  });

  it('ArrowRight opens, ArrowLeft closes; the choice is kept across a remount', async () => {
    const el = await mount([MEMORY, FACTORY]);
    await key(link(el, 'Factory'), 'ArrowRight');
    expect(titles(el)).toContain('Runs');
    await key(link(el, 'Memory'), 'ArrowLeft');
    expect(titles(el)).not.toContain('Files');
    expect(JSON.parse(localStorage.getItem('ag.apps.open')!)).toEqual({
      factory: true,
      memory: false,
    });
    act(() => root?.unmount());
    const again = await mount([MEMORY, FACTORY]);
    expect(titles(again)).toEqual(['Memory', 'Factory', 'Runs']);
  });

  it('the chevron toggles with aria-expanded and stays out of the Tab order', async () => {
    const el = await mount([FACTORY]);
    const chev = el.querySelector<HTMLButtonElement>('.achev')!;
    expect(chev.tabIndex).toBe(-1);
    expect(chev.getAttribute('aria-label')).toBe('Show Factory items');
    await act(async () => chev.click());
    expect(chev.getAttribute('aria-expanded')).toBe('true');
    expect(titles(el)).toEqual(['Factory', 'Runs']);
  });

  it('a group is a row with a chevron and its items one level in; it shuts and opens', async () => {
    const el = await mount([GROUPED]);
    expect(titles(el)).toEqual(['Docs', 'Overview', 'Start', 'Deploy']);
    const group = el.querySelector<HTMLButtonElement>('button.row[aria-expanded]')!;
    expect(group.textContent).toBe('Guides');
    expect(link(el, 'Start').getAttribute('data-depth')).toBe('2');
    expect(link(el, 'Start').getAttribute('aria-current')).toBe('page');
    await act(async () => group.click());
    expect(titles(el)).toEqual(['Docs', 'Overview']);
    await act(async () => group.click());
    expect(titles(el)).toContain('Deploy');
  });

  it('two groups with the same title keep their own state; ArrowLeft shuts a group', async () => {
    const twin = (id: string) => ({
      title: 'Ref',
      href: '',
      group: [{ title: `Page ${id}`, href: `/docs/${id}` }],
    });
    const el = await mount([{ ...GROUPED, items: [twin('a'), twin('b')] }]);
    expect(titles(el)).toEqual(['Docs', 'Page a', 'Page b']);
    const [first] = el.querySelectorAll<HTMLButtonElement>('button.row[aria-expanded]');
    await act(
      async () =>
        void first?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
    );
    expect(titles(el)).toEqual(['Docs', 'Page b']);
  });
});
