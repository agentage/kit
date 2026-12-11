import { useEffect, useRef, useState } from 'react';

// Below this many CSS px the open right panel overlays the center instead of taking its width.
export const NARROW = 1100;

const zoomOf = () =>
  Number(getComputedStyle(document.documentElement).getPropertyValue('--z')) || 1;
const isNarrow = () => window.innerWidth / zoomOf() < NARROW;

// True while the window (after the interface zoom) is narrow; `onNarrow` runs when it becomes so after a resize.
export const useNarrow = (onNarrow: () => void) => {
  const [narrow, setNarrow] = useState(isNarrow);
  useEffect(() => {
    const on = () => setNarrow(isNarrow());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  const cb = useRef(onNarrow);
  const first = useRef(true);
  useEffect(() => {
    cb.current = onNarrow;
  });
  useEffect(() => {
    if (narrow && !first.current) cb.current();
    first.current = false;
  }, [narrow]);
  return narrow;
};
