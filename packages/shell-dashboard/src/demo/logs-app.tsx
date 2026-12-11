import { PanelTab, Region, useAppShell } from '@agentage/app';
import { LogView } from '@agentage/components/log-view';
import { ScrollText } from 'lucide-react';
import { useEffect } from 'react';
import { DEMO_LOGS } from './logs-data.js';

const ERRORS = DEMO_LOGS.filter((l) => l.level === 'error');

// One page; the errors in the bottom panel and the live tail as a right panel tab type.
export const LogsApp = () => {
  const shell = useAppShell();
  useEffect(() => shell.setPages([{ title: 'All lines', path: '' }]));
  return (
    <>
      <div className="demo-fill logs-body">
        <LogView lines={DEMO_LOGS} showTime="absolute" />
      </div>
      <Region name="bottom" title="Errors" count={ERRORS.length}>
        <LogView lines={ERRORS} showTime="absolute" />
      </Region>
      <PanelTab
        type="tail"
        title="Live tail"
        icon={<ScrollText className="i" aria-hidden="true" />}
      >
        {() => <LogView lines={DEMO_LOGS.slice(-8)} showTime="absolute" />}
      </PanelTab>
    </>
  );
};
