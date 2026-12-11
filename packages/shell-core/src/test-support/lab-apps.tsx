import { AppContext, PanelTab, Region, useAppHost, useAppShell, useAppState } from '@agentage/app';
import { useContext, useEffect, useState } from 'react';
import type { Discovery } from '../host/host.types.js';

export const Probe = () => {
  const [draft, setDraft] = useAppState('draft', '');
  const [plain, setPlain] = useState('');
  const [pong, setPong] = useState('');
  const { notify, openTab, route, setPages, setActions } = useAppShell();
  const { api, user } = useAppHost();
  const raw = useContext(AppContext)?.host;
  // No deps: the setters are safe on every render.
  useEffect(() => {
    setPages([
      { title: 'Probe one', path: '' },
      { title: 'Runs', path: 'runs' },
    ]);
    setActions([{ label: 'Run probe', onSelect: () => notify({ text: 'Ran' }), pinned: true }]);
  });
  return (
    <div>
      <h1>Probe one</h1>
      <p>{`At /${route.path}?${new URLSearchParams(route.query).toString()}`}</p>
      <p>User {user?.name ?? user?.email ?? 'none'}</p>
      <input aria-label="Draft" value={draft} onChange={(e) => setDraft(e.target.value)} />
      <input aria-label="Plain" value={plain} onChange={(e) => setPlain(e.target.value)} />
      <button onClick={() => void api<{ url: string }>('/echo').then((d) => setPong(d.url))}>
        Ping
      </button>
      <output>{pong}</output>
      <button onClick={() => notify({ text: 'Notified' })}>Notify</button>
      <button onClick={() => notify({ text: 'Failed', kind: 'error' })}>Fail</button>
      <button onClick={() => void raw?.request('fixture', '/secret', {})}>Sneak</button>
      <button onClick={() => openTab('details')}>Details</button>
      <Region name="nav">
        <p>probe nav</p>
      </Region>
      <Region name="bottom" title="Probe log" count={2}>
        <p>probe log line</p>
      </Region>
      <PanelTab type="details">{() => <p>probe details</p>}</PanelTab>
    </div>
  );
};
export const ProbeTwo = () => {
  const [draft] = useAppState('draft', '');
  return <h1>Probe two {draft}</h1>;
};
export const Fixture = () => <h1>Fixture</h1>;
export const Throws = (): React.ReactNode => {
  throw new Error('lab app throws');
};

const app = (id: string, title: string, order: number, icon?: string) => ({
  id,
  version: '0.1.0',
  app: { title, order, icon, entry: `/app/${id}/app-1.js`, css: `/app/${id}/app-1.css` },
});
export const DOC: Discovery = {
  host: 'local',
  shell: { package: '@agentage/shell-dashboard', version: '0.1.0' },
  extensions: [
    app('fixture', 'Fixture', 20, 'box'),
    app('probe', 'Probe', 10, 'radar'),
    app('throws', 'Throws', 30, 'bomb'),
    { id: 'plain', version: '1.0.0' },
  ],
};
