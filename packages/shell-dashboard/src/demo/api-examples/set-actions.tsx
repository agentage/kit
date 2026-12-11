import { useAppShell } from '@agentage/app';
import { Pencil, Star } from 'lucide-react';
import { useEffect } from 'react';

// The page commands: pinned ones are header buttons, the rest go in "..."; safe on every render.
export const useActions = (starred: boolean, setStarred: (on: boolean) => void) => {
  const shell = useAppShell();
  useEffect(() =>
    shell.setActions([
      {
        label: 'Rename',
        icon: <Pencil aria-hidden="true" />,
        pinned: true,
        onSelect: () => shell.openPopup('rename'),
      },
      {
        label: 'Star',
        icon: <Star aria-hidden="true" />,
        pinned: true,
        pressed: starred,
        onSelect: () => setStarred(!starred),
      },
      { label: 'Delete note', onSelect: () => shell.openPopup('delete') },
    ])
  );
};
