import { describe, expect, it, vi } from 'vitest';
import { createAppBars } from './app-bars.js';

describe('app bars', () => {
  it('an equal page list changes nothing and tells nobody', () => {
    const bars = createAppBars();
    const listener = vi.fn();
    bars.subscribe(listener);
    bars.setPages('memory', [{ title: 'All', path: '' }]);
    const first = bars.snapshot();
    bars.setPages('memory', [{ title: 'All', path: '' }]);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(bars.snapshot()).toBe(first);
    bars.setPages('memory', [{ title: 'All memories', path: '' }]);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('keeps a nav section per app; an equal one changes nothing, null clears it', () => {
    const bars = createAppBars();
    const listener = vi.fn();
    bars.subscribe(listener);
    const make = () => ({ title: 'Memories', items: [{ title: 'a', path: 'a', icon: 'folder' }] });
    bars.setSection('memory', make());
    const first = bars.snapshot();
    bars.setSection('memory', make());
    expect(bars.snapshot()).toBe(first);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(first.get('memory')?.section?.title).toBe('Memories');
    expect(first.get('other')?.section).toBeUndefined();
    bars.setSection('memory', { title: 'Memories', items: [{ title: 'b', path: 'a' }] });
    expect(listener).toHaveBeenCalledTimes(2);
    bars.setSection('memory', null);
    expect(bars.snapshot().get('memory')?.section).toBeNull();
    bars.setSection('memory', null);
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it('keeps the menu per app; the same items change nothing, null clears it', () => {
    const bars = createAppBars();
    const listener = vi.fn();
    bars.subscribe(listener);
    const onSelect = () => undefined;
    bars.setMenu('memory', [{ label: 'Copy path', onSelect }]);
    bars.setMenu('memory', [{ label: 'Copy path', onSelect }]);
    expect(listener).toHaveBeenCalledTimes(1);
    bars.setMenu('memory', [{ label: 'Copy path', onSelect, disabled: true }]);
    expect(listener).toHaveBeenCalledTimes(2);
    bars.setMenu('memory', null);
    expect(bars.snapshot().get('memory')?.menu).toBeNull();
  });

  it('keeps the nav groups per app; equal groups change nothing, null clears them', () => {
    const bars = createAppBars();
    const listener = vi.fn();
    bars.subscribe(listener);
    const make = () => [{ title: 'Guides', items: [{ title: 'a', path: 'a' }] }];
    bars.setNav('docs', make());
    const first = bars.snapshot();
    bars.setNav('docs', make());
    expect(bars.snapshot()).toBe(first);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(first.get('docs')?.nav?.[0]?.title).toBe('Guides');
    expect(first.get('other')?.nav).toBeUndefined();
    bars.setNav('docs', [{ title: 'Guides', items: [{ title: 'b', path: 'a' }] }]);
    expect(listener).toHaveBeenCalledTimes(2);
    bars.setNav('docs', null);
    expect(bars.snapshot().get('docs')?.nav).toBeNull();
  });
});
