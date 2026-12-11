import { Region, useAppShell } from '@agentage/app';

// The details of the page in the right panel; a button opens the Details tab.
export const Aside = ({ path }: { path: string }) => {
  const shell = useAppShell();
  return (
    <>
      <button onClick={() => shell.openAside('details')}>Show details</button>
      <Region name="aside">
        <p>Path: {path}</p>
      </Region>
    </>
  );
};
