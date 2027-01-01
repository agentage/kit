// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { recover, RETRY_MS } from './recover.js';

const reload = vi.fn();
const add = vi.spyOn(window, 'addEventListener');
const page = () => document.querySelector('[data-page="not-loaded"]');

// One load of the page in which `url` is refused.
const load = (url: string) => {
  add.mock.calls.forEach(([type, fn, o]) => removeEventListener(type, fn as EventListener, o));
  add.mockClear();
  document.body.innerHTML = '<div id="root"></div>';
  recover(reload);
  const file = document.createElement('script');
  file.type = 'text/plain';
  file.setAttribute('src', url);
  document.body.append(file);
  file.dispatchEvent(new Event('error'));
  vi.advanceTimersByTime(RETRY_MS);
};

beforeEach(() => {
  vi.useFakeTimers();
  reload.mockClear();
  sessionStorage.clear();
});
afterEach(() => void (vi.unstubAllGlobals(), vi.useRealTimers()));

it('tries again once, then shows the page; its button tries again', () => {
  load('/shell/shell.js');
  expect([reload.mock.calls.length, page()]).toEqual([1, null]);
  load('/shell/shell.js');
  expect(reload).toHaveBeenCalledTimes(1);
  expect(page()?.querySelector('a')?.getAttribute('href')).toBe('/');
  page()?.querySelector('button')?.click();
  expect(reload).toHaveBeenCalledTimes(2);
});

it('a load with no fault gives the next fault its own try', () => {
  load('/shell/shell.js');
  load('/app/probe/app-1.js');
  expect(page()).toBeNull();
  dispatchEvent(new Event('load'));
  load('/shell/shell.js');
  expect([reload.mock.calls.length, page()]).toEqual([2, null]);
});

it('with no storage it shows the page at once, so it never loops', () => {
  vi.stubGlobal('sessionStorage', undefined);
  load('/shell/shell.js');
  expect(reload).not.toHaveBeenCalled();
  expect(page()).not.toBeNull();
});
