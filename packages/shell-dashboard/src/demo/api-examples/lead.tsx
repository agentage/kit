import { Region, useAppShell } from '@agentage/app';

// A back link and the place of the page, left of the title.
export const Lead = ({ folder }: { folder: string }) => {
  const shell = useAppShell();
  return (
    <Region name="lead">
      <button onClick={() => shell.navigate('')}>Notes</button>
      <span>/ {folder}</span>
    </Region>
  );
};
