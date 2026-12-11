import { useAppShell } from '@agentage/app';
import { Button } from '@agentage/components/button';
import { Page, type DemoRow } from './simple-apps.js';

// The notices of this demo: an inbox extension keeps its own list (the shell keeps none).
const NOTICES: DemoRow[] = [
  ['logs 0.1.5 is available', 'market, 3h ago', 'info'],
  ['Synced 12 notes from the cloud host', 'memory, 1h ago', 'ok'],
  ['The nightly build failed on step 3', 'factory, 20m ago', 'error'],
];

// A preinstalled, pinned extension: the notices list, and a button that sends one with notify.
export const InboxApp = () => {
  const shell = useAppShell();
  return (
    <Page label="Notices" rows={NOTICES}>
      <p className="demo-bar">
        <Button
          variant="outline"
          size="sm"
          onClick={() => shell.notify({ text: 'A test notice from the inbox', kind: 'ok' })}
        >
          Send a test notice
        </Button>
      </p>
    </Page>
  );
};
