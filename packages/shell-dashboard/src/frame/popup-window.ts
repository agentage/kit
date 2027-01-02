import { useLayoutEffect, useState } from 'react';
import { backOf } from '../settings/dialog-focus.js';
import { zoomOf } from '../settings/use-dialog-rect.js';
import { knowsPopupChrome } from '../shell-page/desktop-run.js';

type Size = { w: number; h: number };

const NAME = 'agentage-popup';
let current: Window | null = null;

// A second click on Settings brings the open window to the front.
export const focusPopupWindow = (): void => current?.focus();

// No title bar on the popup: the shell draws the head, the desktop draws the window controls over it.
export const overlayPopup = (): boolean =>
  document.documentElement.classList.contains('desktop') && knowsPopupChrome(navigator.userAgent);

// `null` when the desktop refuses the window (version 0.3.0 and older).
const openChild = ({ w, h }: Size): Window | null => {
  const width = Math.round(Math.min(w * zoomOf(), screen.availWidth));
  const height = Math.round(Math.min(h * zoomOf(), screen.availHeight));
  const chrome = overlayPopup() ? ',chrome=overlay' : '';
  const features = `popup=yes,width=${width},height=${height}${chrome}`;
  return window.open('about:blank', NAME, features) ?? null;
};

const copied = (name: string) => name === 'lang' || name.startsWith('data-');

// `desktop` turns on the drag region and the reserve of the head; a native frame needs neither.
const mirrorRoot = (from: HTMLElement, to: HTMLElement) => {
  to.className = from.className;
  if (!overlayPopup()) to.classList.remove('desktop');
  to.classList.add('popup-window');
  // The policy refuses a `style` attribute, not a CSSOM write.
  to.style.cssText = from.style.cssText;
  to.style.backgroundColor = getComputedStyle(from).backgroundColor;
  const names = [...to.getAttributeNames(), ...from.getAttributeNames()].filter(copied);
  for (const name of names) {
    const value = from.getAttribute(name);
    if (value === null) to.removeAttribute(name);
    else to.setAttribute(name, value);
  }
};

const followRoot = (to: HTMLElement) => {
  const from = document.documentElement;
  mirrorRoot(from, to);
  const watch = new MutationObserver(() => mirrorRoot(from, to));
  watch.observe(from, { attributes: true });
  return () => watch.disconnect();
};

// Waits for the sheets, so the body does not show without its styles; a stalled one holds it for 1 s only.
const copySheets = (to: Document) =>
  Promise.all(
    [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')]
      .filter(({ href }) => href)
      .map(
        ({ href }) =>
          new Promise<void>((done) => {
            setTimeout(done, 1000);
            const link = to.createElement('link');
            link.rel = 'stylesheet';
            link.onload = link.onerror = () => done();
            link.href = href;
            to.head.append(link);
          })
      )
  );

// Fills the child, follows the main page, and returns the stop that also closes the child.
const attach = (child: Window, onReady: (body: HTMLElement) => void, onClose: () => void) => {
  let live = true;
  const unfollow = followRoot(child.document.documentElement);
  const closeChild = () => child.close();
  void copySheets(child.document).then(() => live && onReady(child.document.body));
  child.addEventListener('pagehide', onClose);
  window.addEventListener('pagehide', closeChild);
  current = child;
  return () => {
    live = false;
    current = null;
    unfollow();
    child.removeEventListener('pagehide', onClose);
    window.removeEventListener('pagehide', closeChild);
    child.close();
  };
};

type OnBody = (body: HTMLElement | null | undefined) => void;

const start = (size: Size, onBody: OnBody, onClose: () => void) => {
  const back = backOf(document.activeElement);
  const child = openChild(size);
  const stop = child && attach(child, onBody, onClose);
  if (!child) onBody(null);
  return () => {
    onBody(undefined);
    if (!stop) return;
    stop();
    window.focus();
    back?.focus();
  };
};

// The body of an OS window for an open popup: `undefined` until it is ready, `null` when there is none.
export const usePopupWindow = (want: boolean, size: Size, onClose: () => void) => {
  const { w, h } = size;
  const [body, setBody] = useState<HTMLElement | null>();
  useLayoutEffect(
    () => (want ? start({ w, h }, setBody, onClose) : undefined),
    [want, w, h, onClose]
  );
  return want ? body : null;
};
