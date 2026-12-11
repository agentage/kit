import { PanelTab, useAppShell } from '@agentage/app';

// The built-in Details tab: the shell gives its title, icon and URL key (`?tab=details`).
export const Details = ({ path }: { path: string }) => {
  const shell = useAppShell();
  return (
    <>
      <button onClick={() => shell.openTab('details')}>Details</button>
      <PanelTab type="details">{() => <p>Path: {path}</p>}</PanelTab>
    </>
  );
};
