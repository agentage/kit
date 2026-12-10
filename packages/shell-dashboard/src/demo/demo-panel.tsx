import { LogView } from '@agentage/components/log-view';
import type { ReactNode } from 'react';
import { DEMO_LOGS } from './logs-data.js';

// The body of an app tab in the right panel, in demo mode.
export const demoPanel = (app: string): ReactNode =>
  app === 'logs' ? (
    <div className="demo-fill logs-body">
      <LogView lines={DEMO_LOGS} showTime="relative" />
    </div>
  ) : (
    <p className="muted rplace">The {app} app has no side panel view in the demo.</p>
  );
