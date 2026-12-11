import { Region, useAppShell } from '@agentage/app';
import { NavRow, NavTree } from '@agentage/components/nav-tree';

// The app's own list in the left panel, below Apps; the shell lists the declared items itself.
export const Recent = ({ paths }: { paths: string[] }) => {
  const shell = useAppShell();
  return (
    <Region name="nav">
      <NavTree aria-label="Recent notes">
        {paths.map((p) => (
          <NavRow key={p} onClick={() => shell.navigate(p)}>
            {p}
          </NavRow>
        ))}
      </NavTree>
    </Region>
  );
};
