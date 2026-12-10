import { useAppShell } from '@agentage/app';
import { LogView } from '@agentage/components/log-view';
import { useEffect } from 'react';
import { DEMO_LOGS } from './logs-data.js';

export const LogsApp = () => {
  const shell = useAppShell();
  useEffect(() => {
    shell.setPages([
      { title: 'All lines', path: '' },
      { title: 'Errors', path: 'errors' },
    ]);
  }, [shell]);
  const lines =
    shell.route.path === 'errors' ? DEMO_LOGS.filter((l) => l.level === 'error') : DEMO_LOGS;
  return (
    <div className="demo-fill logs-body">
      <LogView lines={lines} showTime="absolute" />
    </div>
  );
};
