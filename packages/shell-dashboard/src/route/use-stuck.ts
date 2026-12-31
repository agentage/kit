import { useEffect, useState } from 'react';

// Longer than the three reads of a slow session.
export const STUCK_MS = 8000;

// True when `waiting` has not ended for this long, so the page can offer a way out.
export const useStuck = (waiting: boolean): boolean => {
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    if (!waiting) return undefined;
    const timer = setTimeout(() => setStuck(true), STUCK_MS);
    return () => (clearTimeout(timer), setStuck(false));
  }, [waiting]);
  return waiting && stuck;
};
