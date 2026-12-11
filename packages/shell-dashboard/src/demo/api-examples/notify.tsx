import { useAppShell } from '@agentage/app';

// A notice: a toast now, and a row in the Inbox later.
export const SaveButton = () => {
  const shell = useAppShell();
  return <button onClick={() => shell.notify({ text: 'Saved', kind: 'ok' })}>Save</button>;
};
