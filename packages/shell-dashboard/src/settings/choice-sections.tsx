import { RadioGroup, RadioGroupItem } from '@agentage/components/radio-group';
import { useState } from 'react';
import { ZOOMS, applyZoom, readZoom, type Zoom } from '../frame/desktop.js';
import type { HostKind } from '@agentage/app';
import { pickHost, useHost } from '../frame/host-state.js';
import { KeyList } from '../frame/shortcuts-dialog.js';

const Head = ({ title, note }: { title: string; note: string }) => (
  <>
    <div className="shead">
      <h3>{title}</h3>
    </div>
    <p className="muted">{note}</p>
  </>
);

// Appearance: one dark theme; the interface zoom is a single choice.
export const AppearanceSection = () => {
  const [zoom, setZoom] = useState<Zoom>(readZoom);
  const pick = (v: string) => {
    const z = Number(v) as Zoom;
    applyZoom(z);
    setZoom(z);
  };
  return (
    <div className="sbody">
      <Head title="Appearance" note="One dark theme." />
      <h4 id="zoom-label">Interface zoom</h4>
      <RadioGroup
        className="choices"
        aria-labelledby="zoom-label"
        value={String(zoom)}
        onValueChange={pick}
      >
        {ZOOMS.map((z) => (
          <RadioGroupItem key={z} value={String(z)}>
            {z}%
          </RadioGroupItem>
        ))}
      </RadioGroup>
    </div>
  );
};

// Hosts: the same single choice as the host select of the desktop window.
export const HostsSection = () => {
  const host = useHost();
  return (
    <div className="sbody">
      <Head title="Hosts" note="Where your extensions run." />
      <RadioGroup
        className="choices"
        aria-label="Host"
        value={host}
        onValueChange={(v) => pickHost(v as HostKind)}
      >
        <RadioGroupItem value="local">Local (this machine)</RadioGroupItem>
        <RadioGroupItem value="cloud">Cloud</RadioGroupItem>
        <RadioGroupItem value="hybrid" aria-disabled="true" aria-describedby="hybrid-soon">
          Hybrid{' '}
          <span id="hybrid-soon" className="soon">
            coming soon
          </span>
        </RadioGroupItem>
      </RadioGroup>
    </div>
  );
};

// Keyboard shortcuts: the same list as Help > Keyboard shortcuts.
export const KeysSection = () => (
  <div className="sbody">
    <Head title="Keyboard shortcuts" note="The keys the shell handles in every app." />
    <KeyList />
  </div>
);
