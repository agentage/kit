import { ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { Item, useDismiss } from './account-popover.js';

type Host = 'local' | 'cloud';

interface Props {
  // The session's host kind; unknown kinds show as Local.
  kind?: string;
  // Demo mode keeps the pick in this page only.
  demo?: boolean;
}

const LABEL: Record<Host, string> = { local: 'Local', cloud: 'Cloud' };

// The desktop app intercepts this navigation and switches the host; the page gets no preload.
const switchHost = (h: Host) => location.assign(`${location.origin}/__desktop/host/${h}`);

// The host select of the desktop window, right of the logo.
export const HostSelect = ({ kind, demo }: Props) => {
  const [host, setHost] = useState<Host>(kind === 'cloud' ? 'cloud' : 'local');
  const [open, setOpen] = useState(false);
  const ref = useDismiss(open, () => setOpen(false));
  const pick = (h: Host) => {
    setOpen(false);
    if (h === host) return;
    if (demo) setHost(h);
    else switchHost(h);
  };
  return (
    <div className="hostsel" ref={ref}>
      <button
        className="hostbtn"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Host: ${LABEL[host]}`}
        onClick={() => setOpen(!open)}
      >
        {LABEL[host]}
        <ChevronDown className="i" aria-hidden="true" />
      </button>
      {open && (
        <div className="pop hostpop" role="menu" aria-label="Host">
          <Item label="Local" on={host === 'local'} onClick={() => pick('local')} />
          <Item label="Cloud" on={host === 'cloud'} onClick={() => pick('cloud')} />
          <Item label="Hybrid" disabled hint={<span className="soon">coming soon</span>} />
        </div>
      )}
    </div>
  );
};
