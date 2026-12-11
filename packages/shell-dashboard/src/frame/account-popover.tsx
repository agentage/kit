import { LogOut } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Account } from './frame.types.js';
import { Menu, MenuItem } from './menu.js';
import { SignInLink } from './sign-in-link.js';

const SIGNED_OUT = 'Not signed in, run agentage setup';

export interface AccountPopoverProps {
  account: Account;
  version: string;
}

const Who = ({ account, version }: AccountPopoverProps) => (
  <>
    <span className="av" aria-hidden="true">
      {account.initials}
    </span>
    <span className="who">
      <b>
        {account.label ?? (
          <>
            Not signed in<span className="sr-only">, run agentage setup</span>
          </>
        )}
      </b>
      <span data-shell-version={version}>shell {version}</span>
    </span>
  </>
);

const Head = ({ account }: { account: Account }): ReactNode => (
  <div className="aphead">
    <span className="av lg" aria-hidden="true">
      {account.initials}
    </span>
    <div className="apwho">
      <div className="apname">
        <b>{account.label ?? SIGNED_OUT}</b>
      </div>
    </div>
  </div>
);

// The account of the left foot: who (outside the menu role) and Sign out; with no sign-out, plain text.
export const AccountPopover = (p: AccountPopoverProps) => {
  const { account } = p;
  if (!account.label && account.signIn)
    return <SignInLink href={account.signIn} version={p.version} />;
  if (!account.onSignOut)
    return (
      <div className={account.pending ? 'acct pending' : 'acct'}>
        <Who {...p} />
      </div>
    );
  return (
    <Menu
      label="Account"
      className="apop"
      head={<Head account={account} />}
      trigger={(t) => (
        <button className={account.pending ? 'acct pending' : 'acct'} {...t}>
          <Who {...p} />
          <span className="sr-only">, account menu</span>
        </button>
      )}
    >
      <MenuItem
        icon={<LogOut className="i" aria-hidden="true" />}
        label="Sign out"
        onClick={account.onSignOut}
      />
    </Menu>
  );
};
