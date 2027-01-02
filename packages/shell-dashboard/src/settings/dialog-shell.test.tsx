// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { DialogShell } from './dialog-shell.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let child: Window;
let close: Mock<() => void>;
const onClose = vi.fn();
const html = document.documentElement;
const render = (open: boolean) =>
  act(async () =>
    root.render(
      <DialogShell open={open} windowed title="Settings" onClose={onClose}>
        <button>Pick</button>
      </DialogShell>
    )
  );
const inPage = () => document.querySelector('[role="dialog"]');

// An iframe gives the child a document and a realm of its own.
beforeEach(() => {
  const frame = document.body.appendChild(document.createElement('iframe'));
  child = frame.contentWindow!;
  close = vi.fn<() => void>();
  child.close = close;
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  html.removeAttribute('class');
  vi.restoreAllMocks();
  onClose.mockClear();
});

describe('a popup in an OS window', () => {
  it('a refused window shows the dialog in the page', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    await render(true);
    expect(open).toHaveBeenCalledWith(
      'about:blank',
      'agentage-popup',
      expect.stringMatching(/^popup=yes,width=\d+,height=\d+$/)
    );
    expect(inPage()?.textContent).toContain('Pick');
  });

  it('the body is in the child, and the shell closes the window', async () => {
    vi.spyOn(window, 'open').mockReturnValue(child);
    await render(true);
    expect(inPage()).toBeNull();
    expect(child.document.title).toBe('Settings');
    expect(child.document.querySelector('.dlg-window')?.textContent).toBe('Pick');
    await render(false);
    expect(close).toHaveBeenCalledTimes(1);
    expect(child.document.querySelector('.dlg-window')).toBeNull();
    child.dispatchEvent(new Event('pagehide'));
    window.dispatchEvent(new Event('pagehide'));
    expect(onClose).not.toHaveBeenCalled();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('a close by the person and Escape close the popup; a page that leaves closes the window', async () => {
    vi.spyOn(window, 'open').mockReturnValue(child);
    await render(true);
    child.dispatchEvent(new Event('pagehide'));
    expect(onClose).toHaveBeenCalledTimes(1);
    child.document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(onClose).toHaveBeenCalledTimes(2);
    window.dispatchEvent(new Event('pagehide'));
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('the child follows <html> without the desktop class, until the close', async () => {
    vi.spyOn(window, 'open').mockReturnValue(child);
    html.className = 'desktop nh';
    await render(true);
    const to = child.document.documentElement;
    expect([...to.classList]).toEqual(['nh', 'popup-window']);
    await act(async () => {
      html.style.setProperty('--z', '1.25');
      html.dataset.theme = 'light';
    });
    expect(to.style.getPropertyValue('--z')).toBe('1.25');
    expect(to.dataset.theme).toBe('light');
    await act(async () => html.removeAttribute('data-theme'));
    expect(to.dataset.theme).toBeUndefined();
    await render(false);
    await act(async () => html.style.removeProperty('--z'));
    expect(to.style.getPropertyValue('--z')).toBe('1.25');
  });

  it.each([
    ['desktop', '0.3.4', true],
    ['desktop', '0.3.3', false],
    ['', '0.3.4', false],
    ['', '0.3.3', false],
  ])('root class "%s", desktop %s: the shell draws the head: %s', async (name, version, head) => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(`x agentage-desktop/${version}`);
    const open = vi.spyOn(window, 'open').mockReturnValue(child);
    html.className = name;
    await render(true);
    const features = /^popup=yes,width=\d+,height=\d+(,chrome=overlay)?$/.exec(
      open.mock.lastCall![2]!
    );
    expect(features?.[1]).toBe(head ? ',chrome=overlay' : undefined);
    const to = child.document;
    expect([...to.documentElement.classList]).toEqual([
      ...(head ? ['desktop'] : []),
      'popup-window',
    ]);
    expect(to.querySelector('.dlg-head h2')?.textContent).toBe(head ? 'Settings' : undefined);
    expect(to.querySelector('.dlg-head button')).toBeNull();
    expect(to.querySelectorAll('.dlg-head > .desk-reserve')).toHaveLength(head ? 1 : 0);
    expect(to.title).toBe('Settings');
  });
});
