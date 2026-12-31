import { ChevronDown, Cloud, Monitor } from 'lucide-react';
import { HOST_LABEL, pickHost, useHost } from './host-state.js';
import { Menu, MenuItem } from './menu.js';

const soon = <span className="soon">coming soon</span>;

// The host select of the desktop window, right of the logo.
export const HostSelect = ({ icon }: { icon?: boolean }) => {
  const host = useHost();
  const Icon = host === 'local' ? Monitor : Cloud;
  return (
    <Menu
      label="Host"
      className="hostpop"
      trigger={(t) => (
        <button className="hostbtn" aria-label={`Host: ${HOST_LABEL[host]}`} {...t}>
          {icon && <Icon className="i sm" aria-hidden="true" />}
          {HOST_LABEL[host]}
          <ChevronDown className="i sm" aria-hidden="true" />
        </button>
      )}
    >
      <MenuItem label="Local" checked={host === 'local'} onClick={() => pickHost('local')} />
      <MenuItem label="Cloud" checked={host === 'cloud'} onClick={() => pickHost('cloud')} />
      <MenuItem label="Hybrid" checked={host === 'hybrid'} disabled hint={soon} />
    </Menu>
  );
};
