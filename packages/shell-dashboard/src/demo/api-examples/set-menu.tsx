import { useAppShell } from '@agentage/app';
import { useEffect } from 'react';

// The items of the "..." menu next to the title; the clear call runs when the app closes.
export const useMenu = (path: string) => {
  const shell = useAppShell();
  useEffect(() => {
    const copy = () => void navigator.clipboard?.writeText(path);
    shell.setMenu([
      { label: 'Copy path', onSelect: copy },
      { label: 'Rename note', onSelect: () => shell.openPopup('rename') },
    ]);
    return () => shell.setMenu(null);
  }, [shell, path]);
};
