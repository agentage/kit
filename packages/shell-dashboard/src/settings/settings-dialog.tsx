import { DialogShell } from './dialog-shell.js';
import { Search } from 'lucide-react';
import { Fragment, useCallback, useState } from 'react';
import type { UsageData } from '../frame/frame.types.js';
import { AppearanceSection, HostsSection } from './choice-sections.js';
import { ExtensionsSection, type ExtensionItem } from './extensions-section.js';
import { placeholderSection } from './placeholder-sections.js';
import { filterGroups } from './settings-sections.js';
import { UsageSection } from './usage-section.js';

interface Props {
  // The open section id; null closes the dialog.
  section: string | null;
  onSection: (id: string | null) => void;
  name: string;
  userId?: string;
  plan?: string;
  usage?: UsageData;
  extensions: ExtensionItem[];
}

const Body = ({ id, ...p }: Omit<Props, 'section' | 'onSection'> & { id: string }) => {
  if (id === 'usage') return <UsageSection usage={p.usage} plan={p.plan} />;
  if (id === 'extensions') return <ExtensionsSection items={p.extensions} />;
  if (id === 'appearance') return <AppearanceSection />;
  if (id === 'hosts') return <HostsSection />;
  return placeholderSection(id, { name: p.name, userId: p.userId });
};

// The settings dialog: search and grouped sections on the left, the chosen section on the right.
export const SettingsDialog = ({ section, onSection, ...p }: Props) => {
  const [query, setQuery] = useState('');
  const open = section !== null;
  const [wasOpen, setWasOpen] = useState(open);
  // Each open starts with the full list.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setQuery('');
  }
  const groups = filterGroups(query);
  const close = useCallback(() => onSection(null), [onSection]);
  return (
    <DialogShell open={section !== null} onClose={close} title="Settings" className="settings">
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
                  <button
                    key={s.id}
                    className="row"
                    aria-current={s.id === section ? 'page' : undefined}
                    onClick={() => onSection(s.id)}
                  >
                    <s.icon className="i" aria-hidden="true" />
                    <span className="lbl">{s.title}</span>
                  </button>
                ))}
              </Fragment>
            ))}
            {groups.length === 0 && <p className="muted small spad">No section matches.</p>}
          </nav>
        </div>
        <div className="smain">{section && <Body id={section} {...p} />}</div>
      </div>
    </DialogShell>
  );
};
