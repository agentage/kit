import { useAppShell } from '@agentage/app';
import { useEffect } from 'react';

// The title and the count of the bottom bar; null hides the bottom panel.
export const useActivityBar = (count: number) => {
  const { setBottomBar } = useAppShell();
  useEffect(() => {
    setBottomBar({ title: 'Activity', count });
    return () => setBottomBar(null);
  }, [setBottomBar, count]);
};
