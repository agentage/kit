import { Avatar } from '@agentage/components/avatar';
import { Button } from '@agentage/components/button';
import { DropdownMenu, DropdownMenuItem } from '@agentage/components/dropdown-menu';
import { LogIn, LogOut } from 'lucide-react';

export interface AccountView {
  label: string | null;
  pending: boolean;
  signIn?: string;
  onSignOut?: () => void;
}

const I = { className: 'size-4', 'aria-hidden': true } as const;

const Menu = ({ label, onSignOut }: { label: string; onSignOut?: () => void }) => (
  <DropdownMenu
    align="end"
    trigger={
      <button className="rounded-full" aria-label={`Account: ${label}`} title={label}>
        <Avatar name={label} size="sm" />
      </button>
    }
  >
    <DropdownMenuItem disabled>{label}</DropdownMenuItem>
    {onSignOut && (
      <DropdownMenuItem icon={<LogOut {...I} />} onClick={onSignOut}>
        Sign out
      </DropdownMenuItem>
    )}
  </DropdownMenu>
);

// The right end of the top bar: one fixed box for pending, Sign in and the account menu.
export const Account = ({ label, pending, signIn, onSignOut }: AccountView) => (
  <div className={pending ? 'docs-account pending' : 'docs-account'} data-region="account">
    {label ? (
      <Menu label={label} onSignOut={onSignOut} />
    ) : signIn ? (
      <Button asChild variant="outline">
        <a href={signIn}>
          <LogIn {...I} />
          Sign in
        </a>
      </Button>
    ) : (
      <span className="text-sm text-muted-foreground">Not signed in</span>
    )}
  </div>
);
