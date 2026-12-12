import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@agentage/components/dropdown-menu';
import { ChevronUp, Command as CommandIcon, LogOut, PanelLeft } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Account } from './frame.types.js';
import { SignInLink } from './sign-in-link.js';

interface Props {
  account: Account;
  version: string;
  apps?: { id: string; version: string }[];
  // The mobile header shows the avatar alone, at the right edge.
  compact?: boolean;
  onPalette: () => void;
  onToggleNav: () => void;
}

const SIGNED_OUT = 'Not signed in, run agentage setup';
const I = { className: 'i', 'aria-hidden': true } as const;

// A plain element, not a component: the menu's Slot passes its props onto the button.
const trigger = ({ account, version, compact }: Pick<Props, 'account' | 'version' | 'compact'>) =>
  compact ? (
    <button
      className="av"
      aria-label={`${account.initials}, Account menu`}
      title={account.label ?? SIGNED_OUT}
    >
      {account.initials}
    </button>
  ) : (
    <button
      className={account.pending ? 'acct pending' : 'acct'}
      title={account.label ?? SIGNED_OUT}
      aria-label="Account menu"
    >
      <span className="av" aria-hidden="true">
        {account.initials}
      </span>
      <span className="who">
        {account.label ? (
          <b>{account.label}</b>
        ) : (
          <b>
            Not signed in<span className="sr-only">, run agentage setup</span>
          </b>
        )}
        <span data-shell-version={version}>shell {version}</span>
      </span>
      <ChevronUp {...I} />
    </button>
  );

// The library label is a small uppercase heading; a name and versions keep their own case.
const Row = ({ children }: { children: ReactNode }) => (
  <div className="px-2.5 py-1.5 text-xs font-semibold text-muted-foreground" data-slot="menu-row">
    {children}
  </div>
);

// The account region: who is signed in, the shell version (`shell 0.3.0`), Sign out.
export const AccountMenu = ({ account, version, apps = [], compact, ...on }: Props) => {
  if (!account.label && account.signIn)
    return <SignInLink href={account.signIn} version={version} compact={compact} />;
  return (
    <DropdownMenu
      side={compact ? 'bottom' : 'top'}
      align={compact ? 'end' : 'start'}
      trigger={trigger({ account, version, compact })}
    >
      <Row>{account.label ?? SIGNED_OUT}</Row>
      <DropdownMenuSeparator />
      <Row>shell {version}</Row>
      {apps.map((a) => (
        <Row key={a.id}>{`${a.id} ${a.version}`}</Row>
      ))}
      <DropdownMenuSeparator />
      <DropdownMenuItem onClick={on.onPalette}>
        <CommandIcon {...I} />
        Command list
      </DropdownMenuItem>
      <DropdownMenuItem onClick={on.onToggleNav}>
        <PanelLeft {...I} />
        Toggle sidebar
      </DropdownMenuItem>
      {account.onSignOut && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={account.onSignOut}>
            <LogOut {...I} />
            Sign out
          </DropdownMenuItem>
        </>
      )}
    </DropdownMenu>
  );
};
