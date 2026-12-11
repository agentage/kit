// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SESSION_CHECK_MS, useSessionWatch } from './session-watch.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const show = (state: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: state });
  document.dispatchEvent(new Event('visibilitychange'));
};

afterEach(() => vi.useRealTimers());

describe('the session watch', () => {
  it('reads when the tab shows again and on one timer while visible, never while hidden', async () => {
    vi.useFakeTimers();
    const reload = vi.fn();
    const Watch = () => (useSessionWatch(reload), null);
    const root = createRoot(document.body.appendChild(document.createElement('div')));
    await act(async () => root.render(<Watch />));
    show('hidden');
    vi.advanceTimersByTime(SESSION_CHECK_MS);
    expect(reload).not.toHaveBeenCalled();
    show('visible');
    expect(reload).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(SESSION_CHECK_MS);
    expect(reload).toHaveBeenCalledTimes(2);
    act(() => root.unmount());
    vi.advanceTimersByTime(SESSION_CHECK_MS);
    show('visible');
    expect(reload).toHaveBeenCalledTimes(2);
  });
});
