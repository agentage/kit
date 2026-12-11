import { PanelTab, Region } from '@agentage/app';
import { LogView } from '@agentage/components/log-view';
import { ScrollText } from 'lucide-react';
import { DEMO_LOGS } from './logs-data.js';

const ERRORS = DEMO_LOGS.filter((l) => l.level === 'error');

// One page and no declared items (a plain app row); errors in the bottom panel, a tail tab type.
export const LogsApp = () => (
  <>
    <div className="demo-fill logs-body">
      <LogView lines={DEMO_LOGS} showTime="absolute" />
    </div>
    <Region name="bottom" title="Errors" count={ERRORS.length}>
      <LogView lines={ERRORS} showTime="absolute" />
    </Region>
    <PanelTab type="tail" title="Live tail" icon={<ScrollText className="i" aria-hidden="true" />}>
      {() => <LogView lines={DEMO_LOGS.slice(-8)} showTime="absolute" />}
    </PanelTab>
  </>
);
