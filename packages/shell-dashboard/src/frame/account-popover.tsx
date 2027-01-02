import { LogOut } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Account } from './frame.types.js';
import { Menu, MenuItem } from './menu.js';
import { SessionKind } from './session-kind.js';

const SIGNED_OUT = 'Not signed in, run agentage setup';

export interface AccountPopoverProps {
  account: Account;
  version: string;
}

const Who = ({ account }: AccountPopoverProps) => (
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
      <SessionKind name={account.session} />
    </span>
  </>
);

const Head = ({ account, version }: AccountPopoverProps): ReactNode => (
  <div className="aphead">
    <span className="av lg" aria-hidden="true">
      {account.initials}
    </span>
    <div className="apwho">
      <div className="apname">
        <b>{account.label ?? SIGNED_OUT}</b>
        <SessionKind name={account.session} />
      </div>
      <span className="apver" data-shell-version={version}>
        shell {version}
      </span>
    </div>
  </div>
);

// The account of the left foot: who (outside the menu role) and Sign out; with no sign-out, plain text.
export const AccountPopover = (p: AccountPopoverProps) => {
  const { account } = p;
  if (!account.onSignOut)
    return (
      <div
        className={account.pending ? 'acct pending' : 'acct'}
        title={`shell ${p.version}`}
        data-shell-version={p.version}
      >
        <Who {...p} />
      </div>
    );
  return (
    <Menu
      label="Account"
      className="apop"
      head={<Head {...p} />}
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
