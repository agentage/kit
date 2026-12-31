import type { Popups } from '@agentage/shell-core';
import { useCallback, useEffect, useState } from 'react';
import { writeStore } from '../lib/storage.js';

const MOBILE = '(max-width: 759px)';
const isMobile = () => window.matchMedia(MOBILE).matches;
const rootHas = (cls: string) => document.documentElement.classList.contains(cls);

// Ctrl+K (or Cmd+K) opens and closes the command list.
export const usePaletteKey = (popups: Popups, palette: string) =>
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 'k') return;
      e.preventDefault();
      popups.toggle(palette);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [popups, palette]);

// The frame's own UI state; the pre-paint script set `nh` on <html> before React.
export const useFrameState = (popups: Popups, palette: string) => {
  const [navHidden, setNavHidden] = useState(() => rootHas('nh'));
  const [drawer, setDrawer] = useState(false);
  const setPalette = useCallback(
    (on: boolean) => (on ? popups.open(palette) : popups.close(palette)),
    [popups, palette]
  );

  useEffect(() => {
    document.documentElement.classList.toggle('nh', navHidden);
    writeStore('ag.navh', navHidden ? '1' : '0');
  }, [navHidden]);
  useEffect(() => {
    document.body.classList.toggle('drawer', drawer);
  }, [drawer]);

  const toggleNav = useCallback(() => {
    if (isMobile()) setDrawer((d) => !d);
    else setNavHidden((h) => !h);
  }, []);

  usePaletteKey(popups, palette);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setDrawer(false);
    const onResize = () => !isMobile() && setDrawer(false);
    document.addEventListener('keydown', onKey);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  return {
    navHidden,
    setNavHidden,
    drawer,
    setDrawer,
    setPalette,
    toggleNav,
  };
};

export type FrameState = ReturnType<typeof useFrameState>;
