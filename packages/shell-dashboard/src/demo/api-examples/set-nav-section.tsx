import { useAppShell } from '@agentage/app';
import { useEffect } from 'react';

// A titled list in the nav panel, below the app rows.
export const useRecent = () => {
  const { setNavSection } = useAppShell();
  useEffect(() => {
    setNavSection({
      title: 'Recent',
      items: [
        { title: 'plan.md', path: 'work/plan.md', icon: 'file', meta: '10m' },
        { title: 'team.md', path: 'people/team.md', icon: 'file', meta: '4d' },
      ],
    });
    return () => setNavSection(null);
  }, [setNavSection]);
};
