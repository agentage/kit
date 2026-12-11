import { Kbd } from '@agentage/components/kbd';
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Blocks,
  PanelLeft,
  Search,
  Server,
  Settings,
  Workflow,
} from 'lucide-react';
import { useState, type MouseEvent, type ReactNode } from 'react';
import { AccountPopover, type AccountPopoverProps } from './account-popover.js';
import type { RegionName } from '@agentage/app';
import { AppRow, useAppsOpen } from './app-rows.js';
import type { NavRow } from './frame.types.js';
import { GroupHead, Tip, addIcon, type Go } from './left-rows.js';
import { HostSelect } from './host-select.js';
import { focusSoon } from './focus.js';
import { Logo } from './logo.js';
import { NAV_SPLIT, Splitter } from './splitter.js';
import type { FrameState } from './use-frame-state.js';

const I = { className: 'i', 'aria-hidden': true } as const;

interface Props {
  // `out` keeps the host, history, Search and the foot; `pending` hides the middle until the session is read.
  access?: 'pending' | 'in' | 'out';
  rows: NavRow[];
  regionRef: (name: RegionName) => (el: HTMLElement | null) => void;
  account: AccountPopoverProps;
  unread: number;
  state: FrameState;
  onNavigate: (href: string) => void;
  onInbox: () => void;
  onSettings: (section?: string) => void;
  // Desktop mode only: the host select right of the logo.
  host: boolean;
}

const Action = ({
  icon,
  label,
  hint,
  onClick,
  className = 'row',
}: {
  icon: ReactNode;
  label: string;
  hint?: ReactNode;
  onClick: () => void;
  className?: string;
}) => (
  <button className={className} onClick={onClick}>
    {icon}
    <span className="lbl">{label}</span>
    {hint}
  </button>
);

// The left card: the header (host, history), then nav, apps with their items, the app's nav, the foot.
export const LeftPanel = ({
  access,
  rows,
  regionRef,
  account,
  unread,
  state,
  host,
  ...on
}: Props) => {
  const out = access === 'out';
  const [appsOpen, setAppsOpen] = useState(true);
  const items = useAppsOpen();
  const go: Go = (e: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)
      return;
    e.preventDefault();
    state.setDrawer(false);
    on.onNavigate(href);
  };
  // A button is not a link: after it navigates, focus goes to the page, never to body.
  const open = (href: string) => (on.onNavigate(href), focusSoon('#main'));
  return (
    <nav
      className="side panel"
      id="nav"
      aria-label="Primary"
      data-pending={access === 'pending' || undefined}
    >
      <div className="lhead">
        <div className="lhost" data-shell-area="host">
          <span className="brand" title="agentage">
            <Logo />
          </span>
          {host && <HostSelect />}
        </div>
        <div className="ngrp" data-shell-area="history">
          <Tip label="Back" icon={<ArrowLeft {...I} />} onClick={() => history.back()} />
          <Tip label="Forward" icon={<ArrowRight {...I} />} onClick={() => history.forward()} />
          <Tip
            label="Hide sidebar"
            icon={<PanelLeft {...I} />}
            onClick={() => (state.toggleNav(), focusSoon('.chead [aria-label="Show sidebar"]'))}
          />
        </div>
      </div>
      <div className="mid">
        <div className="lnav" data-shell-area="nav">
          <Action
            icon={<Search {...I} />}
            label="Search"
            className="row field"
            hint={<Kbd>Ctrl K</Kbd>}
            onClick={() => state.setPalette(true)}
          />
          {!out && (
            <>
              <Action
                icon={<Bell {...I} />}
                label="Inbox"
                className="row inbox"
                hint={
                  unread ? (
                    <span className="pill">
                      {unread}
                      <span className="sr-only"> unread</span>
                    </span>
                  ) : undefined
                }
                onClick={on.onInbox}
              />
              <Action
                icon={<Workflow {...I} />}
                label="Automations"
                onClick={() => open('/factory')}
              />
              <Action
                icon={<Blocks {...I} />}
                label="Extensions market"
                onClick={() => open('/market')}
              />
            </>
          )}
        </div>
        {!out && (
          <div className="lgroup" data-shell-area="apps" role="group" aria-label="Apps">
            <GroupHead
              title="Apps"
              open={appsOpen}
              onToggle={() => setAppsOpen(!appsOpen)}
              action={
                <Tip label="Install extension" icon={addIcon} onClick={() => open('/market')} />
              }
            />
            {appsOpen && !rows.length && <p className="gempty">No extensions installed</p>}
            {appsOpen &&
              rows.map((r) => (
                <AppRow
                  key={r.id}
                  row={r}
                  go={go}
                  open={items.isOpen(r)}
                  onOpen={(on) => items.set(r, on)}
                />
              ))}
          </div>
        )}
        <div className="lgroup lapp" data-region="nav" ref={regionRef('nav')} />
      </div>
      <div className="foot" data-shell-area="account">
        <div className="acctslot" data-region="account">
          <AccountPopover {...account} />
        </div>
        <Tip label="Hosts" icon={<Server {...I} />} onClick={() => on.onSettings('hosts')} />
        <Tip label="Settings" icon={<Settings {...I} />} onClick={() => on.onSettings()} />
      </div>
      <Splitter {...NAV_SPLIT} />
    </nav>
  );
};
