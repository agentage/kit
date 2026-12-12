import { createElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { createAppBars } from './app-bars.js';

const icon = () => createElement('svg', { className: 'i' });

describe('app bars', () => {
  it('an equal page list changes nothing and tells nobody; null clears it', () => {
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
    bars.setPages('memory', null);
    expect(bars.snapshot().get('memory')?.pages).toEqual([]);
  });

  it('actions called on every render with new closures and icons change nothing', () => {
    const bars = createAppBars();
    const listener = vi.fn();
    bars.subscribe(listener);
    const first = vi.fn();
    const later = vi.fn();
    bars.setActions('memory', [{ label: 'Copy', icon: icon(), onSelect: first, pinned: true }]);
    bars.setActions('memory', [{ label: 'Copy', icon: icon(), onSelect: later, pinned: true }]);
    expect(listener).toHaveBeenCalledTimes(1);
    bars.snapshot().get('memory')?.actions?.[0]?.onSelect?.();
    expect(later).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });

  it('a change of pinned, pressed, disabled or the icon tells the shell; null clears', () => {
    const bars = createAppBars();
    const listener = vi.fn();
    bars.subscribe(listener);
    const onSelect = () => undefined;
    bars.setActions('memory', [{ label: 'Wrap', onSelect, pinned: true, pressed: false }]);
    bars.setActions('memory', [{ label: 'Wrap', onSelect, pinned: true, pressed: true }]);
    bars.setActions('memory', [{ label: 'Wrap', onSelect, pinned: false, pressed: true }]);
    bars.setActions('memory', [{ label: 'Wrap', onSelect, disabled: true, pressed: true }]);
    bars.setActions('memory', [
      { label: 'Wrap', onSelect, disabled: true, pressed: true, icon: icon() },
    ]);
    expect(listener).toHaveBeenCalledTimes(5);
    bars.setActions('memory', null);
    expect(bars.snapshot().get('memory')?.actions).toBeNull();
  });

  it('clear drops all an app set and leaves the others', () => {
    const bars = createAppBars();
    bars.setPages('memory', [{ title: 'Files', path: '' }]);
    bars.setActions('memory', [{ label: 'Copy', onSelect: () => undefined }]);
    bars.setPages('logs', [{ title: 'All', path: '' }]);
    const listener = vi.fn();
    bars.subscribe(listener);
    bars.clear('memory');
    expect(bars.snapshot().has('memory')).toBe(false);
    expect(bars.snapshot().get('logs')?.pages).toHaveLength(1);
    bars.clear('memory');
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
