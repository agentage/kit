// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createView, layoutOf, platformOf } from './view.js';

const resize = (width: number) => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  window.dispatchEvent(new Event('resize'));
};

afterEach(() => resize(1024));

describe('the platform and layout source', () => {
  it('platform: desktop by the desktop user agent or ?desktop=1, else web', () => {
    expect(platformOf('', 'Mozilla/5.0 agentage-desktop/0.4.0')).toBe('desktop');
    expect(platformOf('?desktop=1', 'Mozilla/5.0')).toBe('desktop');
    expect(platformOf('?desktop=0', 'Mozilla/5.0')).toBe('web');
  });

  it('layout: phone below 760 (no zoom), narrow below 1100 after the zoom, else wide', () => {
    expect([layoutOf(759, 1), layoutOf(760, 1), layoutOf(1099, 1), layoutOf(1100, 1)]).toEqual([
      'phone',
      'narrow',
      'narrow',
      'wide',
    ]);
    expect(layoutOf(1200, 1.25)).toBe('narrow');
    expect(layoutOf(700, 0.9)).toBe('phone');
  });

  it('is live: a resize across 1100 and 760 tells each subscriber once per change', () => {
    resize(1400);
    const view = createView('web');
    const seen: string[] = [];
    const stop = view.subscribe(() => seen.push(view.layout()));
    resize(1300);
    resize(1000);
    resize(700);
    resize(1200);
    stop();
    resize(700);
    expect(seen).toEqual(['narrow', 'phone', 'wide']);
    expect(view.layout()).toBe('phone');
    expect(view.platform).toBe('web');
  });

  it('removes its resize listener with the last subscriber', () => {
    const off = vi.spyOn(window, 'removeEventListener');
    const view = createView('desktop');
    view.subscribe(() => undefined)();
    expect(off).toHaveBeenCalledWith('resize', expect.any(Function));
  });
});
