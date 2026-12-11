import { Chip } from '@agentage/components/chip';
import { Button } from '@agentage/components/button';

// The center header already shows the app title: the page starts with its list.
const Page = ({ rows }: { rows: [string, string, string][] }) => (
  <div className="demo-page">
    <ul className="demo-list">
      {rows.map(([a, b, c]) => (
        <li key={a}>
          <b>{a}</b>
          <span className="muted">{b}</span>
          <Chip size="sm" variant="secondary">
            {c}
          </Chip>
        </li>
      ))}
    </ul>
  </div>
);

export const MarketApp = () => (
  <Page
    rows={[
      ['logs 0.1.5', 'Event lines and spans for every extension', 'update'],
      ['probe 0.3.0', 'One of every part kind, for tests', 'install'],
      ['factory 0.1.4', 'The code factory board', 'installed'],
    ]}
  />
);

export const CloudApp = () => (
  <Page
    rows={[
      ['core.agentage.io', 'logs, market, cloud', 'healthy'],
      ['platform.agentage.io', 'memory', 'healthy'],
    ]}
  />
);

export const AccountApp = () => (
  <div className="demo-page">
    <p className="muted">Demo User, plan Pro. Tokens and usage are in Settings.</p>
    <Button variant="outline" size="sm">
      Manage tokens
    </Button>
  </div>
);
