import { IconButton } from '@agentage/components/icon-button';
import { Menu } from 'lucide-react';
import { AccountMenu } from './account-menu.js';
import type { Account } from './frame.types.js';
import type { HostName } from './host-title.js';
import { Brand } from './logo.js';

interface Props {
  account: Account;
  version: string;
  apps: { id: string; version: string }[];
  onMenu: () => void;
  onPalette: () => void;
  host?: HostName | null;
}

// Shown below 760 px instead of the docked nav; the nav opens as a drawer.
export const MobileHeader = ({ account, version, apps, host, ...on }: Props) => (
  <header
    className="mh"
    data-region="mobile-header"
    data-shell-area="mobile top bar"
    aria-label="Top bar"
  >
    <IconButton
      className="ib rounded-lg"
      icon={<Menu className="i" aria-hidden="true" />}
      label="Open navigation"
      tooltip={false}
      onClick={on.onMenu}
    />
    <Brand host={host} />
    <AccountMenu
      account={account}
      version={version}
      apps={apps}
      compact
      onPalette={on.onPalette}
      onToggleNav={on.onMenu}
    />
  </header>
);
