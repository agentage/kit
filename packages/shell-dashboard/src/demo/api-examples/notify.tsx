import { useAppShell } from '@agentage/app';

// A notice: a toast for 5 s; the shell keeps no history.
export const SaveButton = () => {
  const shell = useAppShell();
  return <button onClick={() => shell.notify({ text: 'Saved', kind: 'ok' })}>Save</button>;
};
