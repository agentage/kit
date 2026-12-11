import { useAppShell } from '@agentage/app';
import { Button } from '@agentage/components/button';
import { Chip } from '@agentage/components/chip';
import type { ReactNode } from 'react';

export type DemoRow = [string, string, string, ReactNode?];

// The center header already shows the app title: the page starts with its list.
export const Page = ({
  rows,
  label,
  children,
}: {
  rows: DemoRow[];
  label: string;
  children?: ReactNode;
}) => (
  <div className="demo-page">
    {children}
    <ul className="demo-list" aria-label={label}>
      {rows.map(([a, b, c, act]) => (
        <li key={a}>
          <b>{a}</b>
          <span className="muted">{b}</span>
          <Chip size="sm" variant="secondary">
            {c}
          </Chip>
          {act}
        </li>
      ))}
    </ul>
  </div>
);

const OFFERS: [string, string, string][] = [
  ['logs 0.1.5', 'Event lines and spans for every extension', 'update'],
  ['probe 0.3.0', 'One of every part kind, for tests', 'install'],
  ['factory 0.1.4', 'The code factory board', 'installed'],
];

// A preinstalled extension: the extensions market, where the user installs the others.
export const MarketApp = () => {
  const shell = useAppShell();
  const act = (name: string, what: string) =>
    shell.notify({ text: `${name}: ${what} started`, kind: 'info' });
  return (
    <Page
      label="Extensions"
      rows={OFFERS.map(([name, about, state]) => [
        name,
        about,
        state,
        state === 'installed' ? undefined : (
          <Button variant="outline" size="sm" onClick={() => act(name, state)}>
            {state === 'update' ? 'Update' : 'Install'}
            <span className="sr-only"> {name}</span>
          </Button>
        ),
      ])}
    />
  );
};

export const CloudApp = () => (
  <Page
    label="Hosts"
    rows={[
      ['core.agentage.io', 'logs, market, cloud', 'healthy'],
      ['platform.agentage.io', 'memory', 'healthy'],
    ]}
  />
);
