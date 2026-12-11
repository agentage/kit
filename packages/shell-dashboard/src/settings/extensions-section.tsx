import { Chip } from '@agentage/components/chip';
import { Switch } from '@agentage/components/switch';
import { useState } from 'react';
import type { NavRow } from '../frame/frame.types.js';

export interface ExtensionItem {
  id: string;
  title: string;
  version: string;
  state?: NavRow['state'];
}

const VARIANT = { running: 'success', failed: 'destructive', stopped: 'secondary' } as const;

// The installed list; the toggle is local to this page until the host has a start and stop call.
export const ExtensionsSection = ({ items }: { items: ExtensionItem[] }) => {
  const [off, setOff] = useState<Record<string, boolean>>({});
  return (
    <div className="sbody">
      <div className="shead">
        <h3>Extensions</h3>
        <span className="muted">{items.length} installed</span>
      </div>
      {!items.length && <p className="muted">No extensions are installed on this host.</p>}
      <ul className="extlist">
        {items.map((x) => {
          const on = !(off[x.id] ?? x.state === 'stopped');
          const state = on
            ? x.state === 'stopped'
              ? 'running'
              : (x.state ?? 'running')
            : 'stopped';
          return (
            <li key={x.id}>
              <div className="exttitle">
                <b>{x.title}</b>
                <span className="mono muted small sel">
                  {x.id} {x.version}
                </span>
              </div>
              <Chip size="sm" variant={VARIANT[state]}>
                {state}
              </Chip>
              <Switch
                checked={on}
                aria-label={`${on ? 'Stop' : 'Start'} ${x.title}`}
                onCheckedChange={(v) => setOff((o) => ({ ...o, [x.id]: !v }))}
              />
            </li>
          );
        })}
      </ul>
    </div>
  );
};
