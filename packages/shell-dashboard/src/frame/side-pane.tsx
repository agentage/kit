import type { RegionName } from '@agentage/app';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { cn } from '../lib/cn.js';
import { writeStore } from '../lib/storage.js';
import { focusSoon } from './focus.js';
import { SIDE_SPLIT, Splitter } from './splitter.js';

const MOBILE = '(max-width: 759px)';
export const SIDE_TOGGLE = '.chead .sidetog button';
const FOCUSABLE = 'a[href], button, input, [tabindex="0"]';

const onResize = (cb: () => void) => (
  window.addEventListener('resize', cb),
  () => window.removeEventListener('resize', cb)
);
const isPhone = () => !!window.matchMedia?.(MOBILE).matches;

// The side pane's state: hidden (kept, the pre-paint script sets `sph`) and, on a phone, a drawer.
export const useSidePane = () => {
  const [hidden, setHidden] = useState(() => document.documentElement.classList.contains('sph'));
  const [drawer, setDrawer] = useState(false);
  const phone = useSyncExternalStore(onResize, isPhone);
  useEffect(() => {
    document.documentElement.classList.toggle('sph', hidden);
    writeStore('ag.sidepane', hidden ? '0' : '1');
  }, [hidden]);
  const close = useCallback(() => (setDrawer(false), focusSoon(SIDE_TOGGLE)), []);
  const toggle = () => (isPhone() ? setDrawer(!drawer) : setHidden(!hidden));
  const shown = phone ? drawer : !hidden;
  // A drawer left open on a phone is closed on a desktop.
  return { hidden, drawer: phone && drawer, shown, toggle, close };
};

export type SidePaneState = ReturnType<typeof useSidePane>;

// Set on the node, not in state: the observer runs before paint, so main never shifts (CLS 0).
// The center card gets `data-side` too: the header shows the toggle only for a filled pane.
const useShowWhenFilled = (toRegion: (el: HTMLElement | null) => void) => {
  const pane = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const node = body.current;
    if (!node || !pane.current) return;
    const check = () => {
      const empty = node.childNodes.length === 0;
      if (pane.current) pane.current.hidden = empty;
      pane.current?.closest('.center')?.toggleAttribute('data-side', !empty);
    };
    check();
    const watch = new MutationObserver(check);
    watch.observe(node, { childList: true });
    return () => watch.disconnect();
  }, []);
  const ref = useCallback(
    (el: HTMLElement | null) => {
      body.current = el;
      toRegion(el);
    },
    [toRegion]
  );
  return { pane, ref };
};

// The drawer takes focus; Escape or a click outside closes it and focus goes back to the toggle.
const useDrawer = (pane: React.RefObject<HTMLDivElement | null>, side: SidePaneState) => {
  const { drawer, close } = side;
  useEffect(() => {
    if (!drawer) return;
    requestAnimationFrame(() => pane.current?.querySelector<HTMLElement>(FOCUSABLE)?.focus());
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.preventDefault(), close());
    const down = (e: PointerEvent) => {
      const t = e.target as Element;
      if (!pane.current?.contains(t) && !t.closest('.sidetog')) close();
    };
    document.addEventListener('keydown', key);
    document.addEventListener('pointerdown', down);
    return () => (
      document.removeEventListener('keydown', key),
      document.removeEventListener('pointerdown', down)
    );
  }, [drawer, close, pane]);
};

// The `side` region: 260 px, 200 to 420, left of main; on a phone a drawer over the page.
export const SidePane = ({
  regionRef,
  side,
}: {
  regionRef: (name: RegionName) => (el: HTMLElement | null) => void;
  side: SidePaneState;
}) => {
  const { pane, ref } = useShowWhenFilled(regionRef('side'));
  useDrawer(pane, side);
  return (
    <div className={cn('sidepane', side.drawer && 'drawer')} id="sidepane" ref={pane} hidden>
      <div className="rc" data-region="side" ref={ref} />
      <Splitter {...SIDE_SPLIT} />
    </div>
  );
};
