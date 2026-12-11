import { useAppShell } from '@agentage/app';
import { useEffect } from 'react';

// The title becomes a menu of the app's pages.
export const usePages = () => {
  const { setPages } = useAppShell();
  useEffect(() => {
    setPages([
      { title: 'Files', path: '' },
      { title: 'Graph', path: 'graph' },
    ]);
  }, [setPages]);
};
