import { Kbd } from '@agentage/components/kbd';
import type { RegionName } from '@agentage/app';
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
import type { NavRow, NavSectionView } from './frame.types.js';
import { AppRow, GroupHead, SectionGroup, Tip, addIcon, type Go } from './left-rows.js';
import { HostSelect } from './host-select.js';
import { focusSoon } from './focus.js';
import { Logo } from './logo.js';
import { NAV_SPLIT, Splitter } from './splitter.js';
import type { FrameState } from './use-frame-state.js';

const I = { className: 'i', 'aria-hidden': true } as const;

interface Props {
  rows: NavRow[];
  section: NavSectionView | null;
  account: AccountPopoverProps;
  unread: number;
  state: FrameState;
  regionRef: (name: RegionName) => (el: HTMLElement | null) => void;
  onNavigate: (href: string) => void;
  onInbox: () => void;
  onSide: (row: NavRow) => void;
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
  area,
}: {
  icon: ReactNode;
  label: string;
  hint?: ReactNode;
  onClick: () => void;
  className?: string;
  area?: string;
}) => (
  <button className={className} data-shell-area={area} onClick={onClick}>
    {icon}
    <span className="lbl">{label}</span>
    {hint}
  </button>
);

// The left card: top row, actions, the Apps group, the open app's section, the account foot.
export const LeftPanel = ({
  rows,
  section,
  account,
  unread,
  state,
  regionRef,
  host,
  ...on
}: Props) => {
  const [appsOpen, setAppsOpen] = useState(true);
  const go: Go = (e: MouseEvent<HTMLAnchorElement>, href: string) => {
    if (e.defaultPrevented || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey)
      return;
    e.preventDefault();
    state.setDrawer(false);
    on.onNavigate(href);
  };
  // A button is not a link: after it navigates, focus goes to the page, never to body.
  const open = (href: string) => (on.onNavigate(href), focusSoon('#main'));
  const has = (id: string) => rows.some((r) => r.id === id);
  return (
    <nav className="side panel" data-region="nav" id="nav" aria-label="Primary">
      <div className="lhead" data-shell-area="logo + host">
        <span className="brand" title="agentage">
          <Logo />
        </span>
        {host && <HostSelect />}
        <span className="sp" />
        <div className="ngrp" data-shell-area="nav buttons">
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
        <Action
          icon={<Search {...I} />}
          label="Search"
          className="row field"
          area="search"
          hint={<Kbd>Ctrl K</Kbd>}
          onClick={() => state.setPalette(true)}
        />
        <div data-region="notices" ref={regionRef('notices')} className="contents">
          <Action
            icon={<Bell {...I} />}
            label="Inbox"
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
        </div>
        {has('factory') && (
          <Action
            icon={<Workflow {...I} />}
            label="Automations"
            area="top nav row"
            onClick={() => open('/factory')}
          />
        )}
        {has('market') && (
          <Action
            icon={<Blocks {...I} />}
            label="Extensions market"
            area="top nav row"
            onClick={() => open('/market')}
          />
        )}
        <div className="lgroup" data-shell-area="apps list" role="group" aria-label="Apps">
          <GroupHead
            title="Apps"
            open={appsOpen}
            onToggle={() => setAppsOpen(!appsOpen)}
            action={
              <Tip
                label="Install extension"
                icon={addIcon}
                onClick={() => open(has('market') ? '/market' : '/')}
              />
            }
          />
          {appsOpen && rows.map((r) => <AppRow key={r.id} row={r} go={go} onSide={on.onSide} />)}
        </div>
        {section && <SectionGroup section={section} go={go} />}
      </div>
      <div className="foot" data-shell-area="footer">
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
