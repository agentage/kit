// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRegionHost } from '@agentage/shell-core';
import { SidePane, useSidePane } from './side-pane.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('style');
  document.documentElement.className = '';
  localStorage.clear();
});

const phone = (on: boolean) =>
  (window.matchMedia = vi.fn().mockReturnValue({ matches: on }) as typeof window.matchMedia);

// The center header's toggle and the pane, as the frame wires them.
const Harness = ({ regionRef }: { regionRef: Parameters<typeof SidePane>[0]['regionRef'] }) => {
  const side = useSidePane();
  return (
    <div className="center">
      <div className="chead">
        <span className="sidetog">
          <button aria-expanded={side.shown} onClick={side.toggle}>
            toggle
          </button>
        </span>
      </div>
      <SidePane regionRef={regionRef} side={side} />
    </div>
  );
};

const mount = async () => {
  const regions = createRegionHost();
  const el = document.body.appendChild(document.createElement('div'));
  root = createRoot(el);
  await act(async () => root?.render(<Harness regionRef={regions.ref} />));
  return { pane: el.querySelector<HTMLElement>('.sidepane')!, regions };
};

beforeEach(() => phone(false));
const toggle = () => document.querySelector<HTMLButtonElement>('.sidetog button')!;
const fill = async (node: HTMLElement) =>
  act(
    async () =>
      void node.append(Object.assign(document.createElement('button'), { textContent: 'a' }))
  );

describe('side pane', () => {
  it('the toggle hides it on a desktop, kept in ag.sidepane and as `sph` on <html>', async () => {
    const { regions } = await mount();
    await fill(regions.node('side')!);
    expect(toggle().getAttribute('aria-expanded')).toBe('true');
    await act(async () => toggle().click());
    expect(document.documentElement.classList.contains('sph')).toBe(true);
    expect(localStorage.getItem('ag.sidepane')).toBe('0');
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    await act(async () => toggle().click());
    expect(document.documentElement.classList.contains('sph')).toBe(false);
    expect(localStorage.getItem('ag.sidepane')).toBe('1');
  });

  it('starts hidden when the pre-paint script set `sph`', async () => {
    document.documentElement.classList.add('sph');
    await mount();
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
  });

  it('on a phone it is a drawer; Escape closes it and focus goes back to the toggle', async () => {
    phone(true);
    const { pane, regions } = await mount();
    await fill(regions.node('side')!);
    expect(pane.classList.contains('drawer')).toBe(false);
    await act(async () => toggle().click());
    expect(pane.classList.contains('drawer')).toBe(true);
    expect(document.documentElement.classList.contains('sph')).toBe(false);
    await act(async () =>
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    );
    expect(pane.classList.contains('drawer')).toBe(false);
    for (let i = 0; i < 50 && document.activeElement !== toggle(); i++)
      await act(async () => new Promise((r) => setTimeout(r, 10)));
    expect(document.activeElement).toBe(toggle());
  });

  it('is hidden until an app puts content in it, hidden again when it leaves', async () => {
    const { pane, regions } = await mount();
    expect(pane.hidden).toBe(true);
    const node = regions.node('side')!;
    const tree = document.createElement('ul');
    await act(async () => void node.append(tree));
    expect(pane.hidden).toBe(false);
    await act(async () => void tree.remove());
    expect(pane.hidden).toBe(true);
  });

  it('has a splitter: 260 px, 200 to 420, kept in ag.side', async () => {
    const { pane } = await mount();
    const sep = pane.querySelector('[role="separator"]')!;
    expect(sep.getAttribute('aria-label')).toBe('Resize side pane');
    expect([sep.getAttribute('aria-valuenow'), sep.getAttribute('aria-valuemin')]).toEqual([
      '260',
      '200',
    ]);
    expect(sep.getAttribute('aria-valuemax')).toBe('420');
    await act(async () =>
      sep.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    );
    expect(localStorage.getItem('ag.side')).toBe('276');
    expect(document.documentElement.style.getPropertyValue('--side-w')).toBe('276px');
  });
});
