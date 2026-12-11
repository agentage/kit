import { PanelTab, useAppShell } from '@agentage/app';
import { History } from 'lucide-react';

// A tab type of the right panel: one tab per key, each with its own body.
export const HistoryTab = ({ path }: { path: string }) => {
  const shell = useAppShell();
  return (
    <>
      <button onClick={() => shell.openTab('history', { key: path, title: `History: ${path}` })}>
        History
      </button>
      <button onClick={() => shell.closeTab('history', path)}>Close history</button>
      <PanelTab type="history" title="History" icon={<History aria-hidden="true" />}>
        {(tab) => <p>Versions of {tab.key || path}</p>}
      </PanelTab>
    </>
  );
};
