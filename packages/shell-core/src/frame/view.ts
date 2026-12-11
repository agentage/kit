import type { Layout, Platform, ViewSource } from '@agentage/app';

// The dashboard CSS uses the same numbers: `min-width: 760px` is the frame, `.narrow` is set below 1100.
export const PHONE = 760;
export const NARROW = 1100;

// The desktop app's user agent, or `?desktop=1` to see the same frame in a browser.
export const platformOf = (search = location.search, agent = navigator.userAgent): Platform =>
  new URLSearchParams(search).get('desktop') === '1' || agent.includes('agentage-desktop')
    ? 'desktop'
    : 'web';

const zoomOf = () =>
  Number(getComputedStyle(document.documentElement).getPropertyValue('--z')) || 1;

// Phone follows the CSS media query (no zoom); narrow is after the interface zoom.
export const layoutOf = (width = innerWidth, zoom = zoomOf()): Layout =>
  width < PHONE ? 'phone' : width / zoom < NARROW ? 'narrow' : 'wide';

// The one platform and layout source of a shell page; the layout follows window resizes.
export const createView = (platform: Platform): ViewSource => {
  let layout = layoutOf();
  const subs = new Set<() => void>();
  const onResize = () => {
    const next = layoutOf();
    if (next === layout) return;
    layout = next;
    subs.forEach((fn) => fn());
  };
  return {
    platform,
    layout: () => (subs.size ? layout : (layout = layoutOf())),
    subscribe: (fn) => {
      if (!subs.size) addEventListener('resize', onResize);
      subs.add(fn);
      return () => {
        subs.delete(fn);
        if (!subs.size) removeEventListener('resize', onResize);
      };
    },
  };
};
