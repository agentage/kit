import type { ViewSource } from '@agentage/app';
import { useEffect, useRef, useSyncExternalStore } from 'react';

// True while the layout is narrow or phone; `onNarrow` runs when it becomes so after a resize.
export const useNarrow = (view: ViewSource, onNarrow: () => void) => {
  const narrow = useSyncExternalStore(view.subscribe, view.layout) !== 'wide';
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
