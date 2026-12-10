import { Chip } from '@agentage/components/chip';
import { CopyButton } from '@agentage/components/copy-button';
import {
  BarChart3,
  Check,
  ChevronRight,
  KeyRound,
  LogOut,
  Package,
  Server,
  ZoomIn,
} from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ZOOMS, applyZoom, readZoom, type Zoom } from './desktop.js';
import type { Account } from './frame.types.js';
import { SignInLink } from './sign-in-link.js';

const I = { className: 'i', 'aria-hidden': true } as const;
const SIGNED_OUT = 'Not signed in, run agentage setup';

export interface AccountPopoverProps {
  account: Account;
  version: string;
  apps: { id: string; version: string }[];
  plan?: string;
  userId?: string;
  hostKind?: 'local' | 'cloud';
  onUsage: () => void;
  onTokens: () => void;
  onNavigate: (href: string) => void;
}

type Sub = 'host' | 'zoom' | 'apps' | null;

const Item = (p: {
  icon?: ReactNode;
  label: ReactNode;
  on?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  hint?: ReactNode;
}) => (
  <button className="mi" role="menuitem" disabled={p.disabled} onClick={p.onClick}>
    {p.icon}
    <span className="lbl">{p.label}</span>
    {p.hint}
    {p.on && <Check {...I} />}
  </button>
);

const SubRow = (p: {
  id: Sub;
  icon: ReactNode;
  label: string;
  sub: Sub;
  setSub: (s: Sub) => void;
  children: ReactNode;
}) => (
  <div className="subwrap" onMouseEnter={() => p.setSub(p.id)}>
    <button
      className="mi"
      role="menuitem"
      aria-haspopup="menu"
      aria-expanded={p.sub === p.id}
      onClick={() => p.setSub(p.sub === p.id ? null : p.id)}
    >
      {p.icon}
      <span className="lbl">{p.label}</span>
      <ChevronRight {...I} />
    </button>
    {p.sub === p.id && (
      <div className="pop flyout" role="menu" aria-label={p.label}>
        {p.children}
      </div>
    )}
  </div>
);

// Closes on a press outside and on Escape.
const useDismiss = (open: boolean, close: () => void) => {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && close();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.preventDefault(), close());
    document.addEventListener('pointerdown', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('keydown', key);
    };
  }, [open, close]);
  return ref;
};

// The account popover of the left foot: who, host, zoom, apps, usage, tokens, sign out.
export const AccountPopover = (p: AccountPopoverProps) => {
  const [open, setOpen] = useState(false);
  const [sub, setSub] = useState<Sub>(null);
  const [host, setHost] = useState(p.hostKind ?? 'local');
  const [zoom, setZoom] = useState<Zoom>(readZoom);
  const close = () => (setOpen(false), setSub(null));
  const ref = useDismiss(open, close);
  const { account } = p;
  if (!account.label && account.signIn)
    return <SignInLink href={account.signIn} version={p.version} />;
  const name = account.label ?? SIGNED_OUT;
  const act = (fn?: () => void) => () => (close(), fn?.());
  return (
    <div className="apwrap" ref={ref}>
      <button
        className={account.pending ? 'acct pending' : 'acct'}
        title={name}
        aria-label="Account menu"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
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
          <span data-shell-version={p.version}>shell {p.version}</span>
        </span>
      </button>
      {open && (
        <div className="pop apop" role="menu" aria-label="Account">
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
                  <span className="mono">ID: {p.userId}</span>
                  <CopyButton
                    text={p.userId}
                    iconOnly
                    size="sm"
                    variant="ghost"
                    label="Copy user id"
                  />
                </div>
              )}
            </div>
          </div>
          <hr />
          <SubRow id="host" icon={<Server {...I} />} label="Host" sub={sub} setSub={setSub}>
            <Item label="Local" on={host === 'local'} onClick={() => setHost('local')} />
            <Item label="Cloud" on={host === 'cloud'} onClick={() => setHost('cloud')} />
            <Item label="Hybrid" disabled hint={<span className="soon">coming soon</span>} />
          </SubRow>
          <SubRow
            id="zoom"
            icon={<ZoomIn {...I} />}
            label="Interface zoom"
            sub={sub}
            setSub={setSub}
          >
            {ZOOMS.map((z) => (
              <Item
                key={z}
                label={`${z}%`}
                on={zoom === z}
                onClick={() => (applyZoom(z), setZoom(z))}
              />
            ))}
          </SubRow>
          <SubRow
            id="apps"
            icon={<Package {...I} />}
            label="Installed apps"
            sub={sub}
            setSub={setSub}
          >
            <div className="mrow mono">shell {p.version}</div>
            {p.apps.map((a) => (
              <div className="mrow mono" key={a.id}>
                {a.id} {a.version}
              </div>
            ))}
          </SubRow>
          <hr />
          <div onMouseEnter={() => setSub(null)}>
            <Item icon={<BarChart3 {...I} />} label="Usage" onClick={act(p.onUsage)} />
            <Item icon={<KeyRound {...I} />} label="Tokens" onClick={act(p.onTokens)} />
            {account.onSignOut || account.links?.signOut ? (
              <>
                <hr />
                <Item
                  icon={<LogOut {...I} />}
                  label="Sign out"
                  onClick={act(account.onSignOut ?? (() => p.onNavigate(account.links!.signOut!)))}
                />
              </>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
};
