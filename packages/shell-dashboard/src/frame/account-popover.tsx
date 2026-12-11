import { Chip } from '@agentage/components/chip';
import { CopyButton } from '@agentage/components/copy-button';
import { BarChart3, KeyRound, LogOut } from 'lucide-react';
import type { Account } from './frame.types.js';
import { Menu, MenuItem } from './menu.js';
import { SignInLink } from './sign-in-link.js';

const I = { className: 'i', 'aria-hidden': true } as const;
const SIGNED_OUT = 'Not signed in, run agentage setup';

export interface AccountPopoverProps {
  account: Account;
  version: string;
  plan?: string;
  userId?: string;
  onUsage: () => void;
  onTokens: () => void;
  onNavigate: (href: string) => void;
}

// The account menu of the left foot: who (outside the menu role), usage, tokens, sign out.
export const AccountPopover = (p: AccountPopoverProps) => {
  const { account } = p;
  if (!account.label && account.signIn)
    return <SignInLink href={account.signIn} version={p.version} />;
  const name = account.label ?? SIGNED_OUT;
  const signOut =
    account.onSignOut ?? (account.links?.signOut && (() => p.onNavigate(account.links!.signOut!)));
  const head = (
    <div className="aphead">
      <span className="av lg" aria-hidden="true">
        {account.initials}
      </span>
      <div className="apwho">
        <div className="apname">
          <b>{name}</b>
          {p.plan && (
            <Chip size="sm" variant="secondary">
              {p.plan}
            </Chip>
          )}
        </div>
        {p.userId && (
          <div className="apid">
            <span className="mono sel">ID: {p.userId}</span>
            <CopyButton text={p.userId} iconOnly size="sm" variant="ghost" label="Copy user id" />
          </div>
        )}
      </div>
    </div>
  );
  return (
    <Menu
      label="Account"
      className="apop"
      head={head}
      trigger={(t) => (
        <button className={account.pending ? 'acct pending' : 'acct'} {...t}>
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
            <span data-shell-version={p.version}>shell {p.version}</span>
            <span className="sr-only">, account menu</span>
          </span>
        </button>
      )}
    >
      <MenuItem icon={<BarChart3 {...I} />} label="Usage" onClick={p.onUsage} />
      <MenuItem icon={<KeyRound {...I} />} label="Tokens" onClick={p.onTokens} />
      {signOut && (
        <>
          <hr />
          <MenuItem icon={<LogOut {...I} />} label="Sign out" onClick={signOut} />
        </>
      )}
    </Menu>
  );
};
