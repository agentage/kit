import { IconButton } from '@agentage/components/icon-button';
import { Bell, Menu } from 'lucide-react';
import { AccountMenu } from './account-menu.js';
import type { Account } from './frame.types.js';
import { Brand } from './logo.js';

interface Props {
  account: Account;
  version: string;
  apps: { id: string; version: string }[];
  unread: number;
  onMenu: () => void;
  // Missing: no Inbox button (signed out).
  onInbox?: () => void;
  onPalette: () => void;
  onNavigate: (href: string) => void;
}

// Shown below 760 px instead of the docked nav; the nav opens as a drawer.
export const MobileHeader = ({ account, version, apps, unread, ...on }: Props) => (
  <header
    className="mh"
    data-region="mobile-header"
    data-shell-area="mobile top bar"
    aria-label="Top bar"
  >
    <IconButton
      className="ib rounded-lg"
      icon={<Menu className="i" aria-hidden="true" />}
      aria-label="Open navigation"
      onClick={on.onMenu}
    />
    <Brand />
    {on.onInbox && (
      <IconButton
        className="ib rounded-lg"
        icon={
          <span className="bellwrap">
            <Bell className="i" aria-hidden="true" />
            <span className={unread ? 'dot on' : 'dot'} />
          </span>
        }
        aria-label="Inbox"
        onClick={on.onInbox}
      />
    )}
    <AccountMenu
      account={account}
      version={version}
      apps={apps}
      compact
      onPalette={on.onPalette}
      onToggleNav={on.onMenu}
      onNavigate={on.onNavigate}
    />
  </header>
);
