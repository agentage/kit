import { DialogShell } from './dialog-shell.js';
import type { Platform } from '@agentage/app';
import { Search } from 'lucide-react';
import { Fragment, useCallback, useState, type ReactNode } from 'react';
import { focusSoon } from '../frame/focus.js';
import { AppearanceSection, HostsSection, KeysSection } from './choice-sections.js';
import {
  filterEntries,
  filterGroups,
  sectionFor,
  type ExtensionSettings,
  type SettingsSection,
} from './settings-sections.js';

interface Props {
  // The open section id; null closes the dialog.
  section: string | null;
  onSection: (id: string | null) => void;
  // The installed extensions that declare a settings page.
  entries: ExtensionSettings[];
  onNavigate: (href: string) => void;
  platform: Platform;
  // Ask for an OS window in place of the in-page dialog.
  windowed?: boolean;
}

const BODIES: Record<string, () => ReactNode> = {
  appearance: () => <AppearanceSection />,
  keys: () => <KeysSection />,
  hosts: () => <HostsSection />,
};

const Row = (p: { current?: boolean; icon: ReactNode; title: string; onClick: () => void }) => (
  <button className="row" aria-current={p.current ? 'page' : undefined} onClick={p.onClick}>
    {p.icon}
    <span className="lbl">{p.title}</span>
  </button>
);

const iconOf = (s: SettingsSection) => <s.icon className="i" aria-hidden="true" />;

// The extension entries under a group heading: each one leaves the dialog for the app's page.
const Entries = ({ list, go }: { list: ExtensionSettings[]; go: (href: string) => void }) => (
  <div role="group" aria-labelledby="sext">
    <div className="ghead">
      <span className="gtitle" id="sext">
        Extensions
      </span>
    </div>
    {list.map((x) => (
      <Row key={x.id} icon={x.icon} title={x.title} onClick={() => go(x.href)} />
    ))}
  </div>
);

// The settings dialog: search and the shell's sections on the left, the chosen section on the right.
export const SettingsDialog = ({ section, onSection, entries, platform, ...p }: Props) => {
  const [query, setQuery] = useState('');
  const open = section !== null;
  const [wasOpen, setWasOpen] = useState(open);
  // Each open starts with the full list.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setQuery('');
  }
  const groups = filterGroups(query, platform);
  const current = section === null ? null : sectionFor(section, platform);
  const list = filterEntries(query, entries);
  const close = useCallback(() => onSection(null), [onSection]);
  const go = (href: string) => (close(), p.onNavigate(href), focusSoon('#main'));
  return (
    <DialogShell
      open={open}
      onClose={close}
      title="Settings"
      className="settings"
      windowed={p.windowed}
    >
      <div className="sgrid">
        <div className="snav">
          <label className="field">
            <Search className="i" aria-hidden="true" />
            <input
              placeholder="Search"
              aria-label="Search settings"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <nav aria-label="Settings sections">
            {groups.map((g, i) => (
              <Fragment key={g[0]!.id}>
                {i > 0 && <hr />}
                {g.map((s) => (
                  <Row
                    key={s.id}
                    current={s.id === current}
                    icon={iconOf(s)}
                    title={s.title}
                    onClick={() => onSection(s.id)}
                  />
                ))}
              </Fragment>
            ))}
            {list.length > 0 && groups.length > 0 && <hr />}
            {list.length > 0 && <Entries list={list} go={go} />}
            {!groups.length && !list.length && (
              <p className="muted small spad">No section matches.</p>
            )}
          </nav>
        </div>
        <div className="smain">{current && BODIES[current]?.()}</div>
      </div>
    </DialogShell>
  );
};
