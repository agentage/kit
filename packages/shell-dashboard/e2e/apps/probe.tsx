import { PanelTab, Region, useAppHost, useAppShell, useAppState } from '@agentage/app';
import { useEffect, useState } from 'react';

declare const BUILD: string;

const Details = () => {
  const [draft] = useAppState('draft', '');
  return <p>probe details, draft {draft}</p>;
};

export default function Probe() {
  const [draft, setDraft] = useAppState('draft', '');
  const [pong, setPong] = useState('');
  const { notify, openTab, route, setPages } = useAppShell();
  const { api, user } = useAppHost();
  useEffect(() =>
    setPages([
      { title: 'Probe', path: '' },
      { title: 'Runs', path: 'runs' },
    ])
  );
  return (
    <div className="scroll">
      <h1>Probe</h1>
      <p>{`At /${route.path}?${new URLSearchParams(route.query).toString()}`}</p>
      <p>Build {BUILD}</p>
      <p>User {user?.name ?? user?.email ?? 'none'}</p>
      <label>
        Draft <input value={draft} onChange={(e) => setDraft(e.target.value)} />
      </label>
      <button
        onClick={() =>
          void api<{ msg: string }>('/echo?msg=hi').then((d) => setPong(`pong ${d.msg}`))
        }
      >
        Ping
      </button>
      <p>{pong}</p>
      <button onClick={() => notify({ text: 'Notified' })}>Notify</button>
      <button onClick={() => notify({ text: 'Saved', kind: 'ok' })}>Say ok</button>
      <button onClick={() => notify({ text: 'Broke', kind: 'error' })}>Say error</button>
      <button onClick={() => openTab('details')}>Details</button>
      <PanelTab type="details">{() => <Details />}</PanelTab>
      <Region name="bottom" title="Probe log" count={1}>
        <p>probe log line</p>
      </Region>
    </div>
  );
}
