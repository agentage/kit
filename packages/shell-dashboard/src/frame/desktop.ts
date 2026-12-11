import { readStore, writeStore } from '../lib/storage.js';

export const ZOOMS = [90, 100, 110, 125] as const;
export type Zoom = (typeof ZOOMS)[number];

// The desktop app's user agent, or `?desktop=1` to see the same frame in a browser.
export const applyDesktopMode = (): boolean => {
  const forced = new URLSearchParams(location.search).get('desktop') === '1';
  const on = forced || navigator.userAgent.includes('agentage-desktop');
  document.documentElement.classList.toggle('desktop', on);
  document.documentElement.classList.toggle('desktop-sim', forced);
  return on;
};

export const readZoom = (): Zoom => {
  const n = Number(readStore('ag.zoom'));
  return (ZOOMS as readonly number[]).includes(n) ? (n as Zoom) : 100;
};

// CSS zoom on <html>, so portals (menus, dialogs) scale with the frame; `--z` keeps the desktop reserve exact.
export const applyZoom = (z: Zoom): void => {
  const root = document.documentElement;
  root.style.setProperty('zoom', String(z / 100));
  root.style.setProperty('--z', String(z / 100));
  writeStore('ag.zoom', String(z));
  window.dispatchEvent(new Event('resize'));
};
