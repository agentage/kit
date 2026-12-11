import type { ActionItem, RegionInfo, RegionName, ShellPort } from '@agentage/app';
import type { ShellRegions } from '@agentage/shell-core';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '../lib/cn.js';
import { BottomPanel, useBottomOpen } from './bottom-panel.js';
import { CenterHeader } from './center-header.js';
import { frameCommands } from './commands.js';
import { FrameDialogs, KEYS, PALETTE, settingsOf, useFramePopups } from './dialogs.js';
import type { Account, NavRow, PageItem, ShellExtras } from './frame.types.js';
import { LeftPanel } from './left-panel.js';
import { MobileHeader } from './mobile-header.js';
import { ReviewBar } from './review-bar.js';
import { RightPanel } from './right-panel.js';
import { SidePane, useSidePane } from './side-pane.js';
import { useFrameState } from './use-frame-state.js';
import { useNarrow } from './use-narrow.js';
import { focusSoon } from './focus.js';
import { initHost } from './host-state.js';
import { useLeadWatch } from './use-lead-watch.js';
import { useRightPanel } from './use-right-panel.js';

export interface FrameProps {
  // Whether the session is read, has a user (`in`) or none (`out`): out shows only the shell's own parts.
  access?: 'pending' | 'in' | 'out';
  // The center header shows no lead (the welcome and sign-in pages).
  bare?: boolean;
  // The name of a page the shell fills itself: the main box is then a shell area, not an app region.
  shellPage?: string;
  rows: NavRow[];
  account: Account;
  version: string;
  // The title in the center header (the open app's title).
  title: string;
  // The open app's pages (the title menu) and page commands (setActions).
  pages?: PageItem[];
  actions?: ActionItem[] | null;
  // The `?tab=` of the URL and its writer; the right panel tabs follow it both ways.
  tab: string | null;
  setTab: (tab: string | null, push?: boolean) => void;
  unread?: number;
  // The bar of the mounted `<Region name="bottom">`; none hides the bottom panel.
  bottom?: RegionInfo;
  // The installed apps and versions, listed in the account popover.
  apps?: { id: string; version: string }[];
  extras?: ShellExtras;
  // The session's host kind (`local`, `cloud`), shown by the desktop host select.
  hostKind?: string;
  regionRef: (name: RegionName) => (el: HTMLElement | null) => void;
  // The popups and typed tabs the apps register; tests may leave them out.
  slots?: Pick<ShellRegions, 'popups' | 'tabs'>;
  onNavigate: (href: string) => void;
  // The shell's Inbox body, drawn in the Inbox tab.
  inbox?: ReactNode;
  // Demo: the port of the open app for the review bar.
  reviewPort?: ShellPort | null;
  children: ReactNode;
}

// Three cards on the window: left (nav), center (the open app), right (tabs over their bodies).
export const Frame = (p: FrameProps) => {
  const { popups, typed, section, setSettings, count } = useFramePopups(p.slots);
  const state = useFrameState(popups, PALETTE);
  const group = useRef<HTMLDivElement>(null);
  useLeadWatch(group);
  useEffect(() => void (document.title = `${p.title} - agentage`), [p.title]);
  const app = p.rows.find((r) => r.current)?.id;
  const x = p.extras ?? {};
  const locked = p.access === 'out';
  const right = useRightPanel({ tab: p.tab, setTab: p.setTab, seed: x.tab, typed, app });
  const { tabs } = right;
  const side = useSidePane();
  const [bottomOpen, setBottomOpen] = useBottomOpen(app ?? '');
  const narrow = useNarrow(() => tabs.open && tabs.closePanel(false));
  const commands = frameCommands(
    {
      ...p,
      onInbox: locked ? undefined : right.onInbox,
      onDetails: right.onDetails,
      onSettings: () => setSettings('account'),
      onToggleRight: locked ? undefined : right.toggleRight,
      onToggleBottom: p.bottom && (() => setBottomOpen(!bottomOpen)),
    },
    state
  );
  const [desktop] = useState(() => document.documentElement.classList.contains('desktop'));
  useEffect(() => initHost(p.hostKind ?? x.hostKind, x.demo), [p.hostKind, x.hostKind, x.demo]);
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <div
        className={cn(
          'app',
          tabs.open && !locked && 'r-open',
          tabs.open && !locked && tabs.mode === 'full' && 'r-full',
          narrow && 'narrow'
        )}
        data-popups={count || undefined}
        data-tab-types={right.types.size || undefined}
      >
        <MobileHeader
          account={p.account}
          version={p.version}
          apps={p.apps ?? []}
          unread={p.unread ?? 0}
          onMenu={state.toggleNav}
          onInbox={locked ? undefined : right.onInbox}
          onPalette={() => state.setPalette(true)}
          onNavigate={p.onNavigate}
        />
        <LeftPanel
          rows={p.rows}
          regionRef={p.regionRef}
          account={{
            account: p.account,
            version: p.version,
            plan: x.plan,
            userId: x.userId,
            onUsage: () => setSettings('usage'),
            onTokens: () => setSettings('tokens'),
            onNavigate: p.onNavigate,
          }}
          access={p.access}
          unread={p.unread ?? 0}
          state={state}
          onNavigate={p.onNavigate}
          onInbox={right.onInbox}
          onSettings={(s) => setSettings(s ?? 'account')}
          host={desktop}
        />
        <div className="center panel">
          <CenterHeader
            title={p.title}
            pages={p.pages ?? []}
            actions={p.actions ?? []}
            navHidden={state.navHidden}
            rightOpen={tabs.open}
            bare={p.bare}
            side={side}
            group={group}
            regionRef={p.regionRef}
            onShowNav={() => (
              state.setNavHidden(false),
              focusSoon('nav [aria-label="Hide sidebar"]')
            )}
            onNavigate={p.onNavigate}
            onToggleRight={locked ? undefined : right.toggleRight}
            onShortcuts={() => popups.open(KEYS)}
          />
          <h1 className="sr-only">{p.title}</h1>
          <div className="split">
            <SidePane regionRef={p.regionRef} side={side} />
            <main
              {...(p.shellPage ? { 'data-shell-area': p.shellPage } : { 'data-region': 'main' })}
              id="main"
              tabIndex={-1}
              aria-label={p.title}
            >
              {p.children}
            </main>
          </div>
          <BottomPanel
            info={p.bottom}
            open={bottomOpen}
            onOpen={setBottomOpen}
            regionRef={p.regionRef}
          />
        </div>
        {!locked && (
          <RightPanel tabs={tabs} typed={typed} types={right.types} app={app} inbox={p.inbox} />
        )}
      </div>
      <div className="desk-reserve" aria-hidden="true" />
      <button
        className={cn('scrim', state.drawer && 'on')}
        aria-label="Close navigation"
        tabIndex={-1}
        onClick={() => state.setDrawer(false)}
      />
      <FrameDialogs
        popups={popups}
        commands={commands}
        section={section}
        onSection={setSettings}
        settings={settingsOf(p)}
      />
      {x.demo && <ReviewBar port={p.reviewPort ?? null} onSide={side.toggle} />}
    </>
  );
};
