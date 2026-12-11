import type { AsideKey, MenuEntry, RegionName } from '@agentage/app';
import { ChevronUp } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '../lib/cn.js';
import { SettingsDialog } from '../settings/settings-dialog.js';
import { CenterHeader } from './center-header.js';
import { CommandList } from './command-list.js';
import { frameCommands } from './commands.js';
import type {
  Account,
  BottomState,
  NavRow,
  NavSectionView,
  PageItem,
  ShellExtras,
} from './frame.types.js';
import { LeftPanel } from './left-panel.js';
import { MobileHeader } from './mobile-header.js';
import { RightPanel, appTab } from './right-panel.js';
import { SidePane } from './side-pane.js';
import { BOTTOM_SPLIT, Splitter } from './splitter.js';
import { useFrameState } from './use-frame-state.js';
import { useNarrow } from './use-narrow.js';
import { focusSoon } from './focus.js';
import { initHost } from './host-state.js';
import { ShortcutsDialog } from './shortcuts-dialog.js';
import { useLeadWatch } from './use-lead-watch.js';
import { asideTab, useRightTabs } from './use-right-tabs.js';

export interface FrameProps {
  rows: NavRow[];
  account: Account;
  version: string;
  // The title in the center header (the open app's title).
  title: string;
  // The open app's pages, in the title's "..." menu.
  pages?: PageItem[];
  // The open app's "..." menu items; none hides the button.
  menu?: MenuEntry[] | null;
  // The open app's titled nav list, below the Apps group.
  section?: NavSectionView | null;
  // The aside key of the URL; the right panel tabs follow it both ways.
  asideKey: AsideKey | null;
  onAside: (key: AsideKey | null) => void;
  unread?: number;
  // The bottom region shows only when an app fills it (S1.4.1); closed by default.
  bottom?: BottomState | null;
  // The installed apps and versions, listed in the account popover.
  apps?: { id: string; version: string }[];
  extras?: ShellExtras;
  // The session's host kind (`local`, `cloud`), shown by the desktop host select.
  hostKind?: string;
  regionRef: (name: RegionName) => (el: HTMLElement | null) => void;
  onNavigate: (href: string) => void;
  // The open app has a details aside: the command list gets "Toggle details".
  onDetails?: () => void;
  children: ReactNode;
}

// Three cards on the window: left (nav), center (the open app), right (tabs over the aside).
export const Frame = (p: FrameProps) => {
  const state = useFrameState();
  const [settings, setSettings] = useState<string | null>(null);
  const group = useRef<HTMLDivElement>(null);
  useLeadWatch(group);
  useEffect(() => void (document.title = `${p.title} - agentage`), [p.title]);
  const tabs = useRightTabs({ aside: p.asideKey, setAside: p.onAside, initial: p.extras?.tabs });
  const narrow = useNarrow(() => tabs.open && tabs.closePanel());
  const onInbox = () => tabs.add(asideTab('inbox'));
  const fallback = asideTab(p.onDetails ? 'details' : 'inbox');
  const toggleRight = () => {
    const opening = !tabs.open;
    tabs.toggle(fallback);
    focusSoon(
      opening ? 'aside [aria-label="Hide side panel"]' : '.chead [aria-label="Show side panel"]'
    );
  };
  const x = p.extras ?? {};
  const commands = frameCommands(
    {
      ...p,
      onInbox,
      onDetails: p.onDetails && (() => tabs.add(asideTab('details'))),
      onSettings: () => setSettings('account'),
      onToggleRight: toggleRight,
    },
    state
  );
  const [desktop] = useState(() => document.documentElement.classList.contains('desktop'));
  useEffect(() => initHost(p.hostKind ?? x.hostKind, x.demo), [p.hostKind, x.hostKind, x.demo]);
  const [keys, setKeys] = useState(false);
  const apps = p.apps ?? [];
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <div
        className={cn(
          'app',
          tabs.open && 'r-open',
          tabs.open && tabs.mode === 'full' && 'r-full',
          narrow && 'narrow'
        )}
      >
        <MobileHeader
          account={p.account}
          version={p.version}
          apps={apps}
          unread={p.unread ?? 0}
          onMenu={state.toggleNav}
          onInbox={onInbox}
          onPalette={() => state.setPalette(true)}
          onNavigate={p.onNavigate}
        />
        <LeftPanel
          rows={p.rows}
          section={p.section ?? null}
          account={{
            account: p.account,
            version: p.version,
            plan: x.plan,
            userId: x.userId,
            onUsage: () => setSettings('usage'),
            onTokens: () => setSettings('tokens'),
            onNavigate: p.onNavigate,
          }}
          unread={p.unread ?? 0}
          state={state}
          regionRef={p.regionRef}
          onNavigate={p.onNavigate}
          onInbox={onInbox}
          onSide={(r) => tabs.add(appTab(r))}
          onSettings={(s) => setSettings(s ?? 'account')}
          host={desktop}
        />
        <div className="center panel">
          <CenterHeader
            title={p.title}
            pages={p.pages ?? []}
            menu={p.menu ?? []}
            navHidden={state.navHidden}
            rightOpen={tabs.open}
            group={group}
            regionRef={p.regionRef}
            onShowNav={() => (
              state.setNavHidden(false),
              focusSoon('nav [aria-label="Hide sidebar"]')
            )}
            onNavigate={p.onNavigate}
            onToggleRight={toggleRight}
            onShortcuts={() => setKeys(true)}
          />
          <h1 className="sr-only">{p.title}</h1>
          <div className="split">
            <SidePane regionRef={p.regionRef} />
            <main data-region="main" id="main" tabIndex={-1} aria-label={p.title}>
              {p.children}
            </main>
          </div>
          <section
            className="bottom"
            aria-label={p.bottom?.title ?? 'Bottom panel'}
            hidden={!p.bottom}
          >
            <Splitter {...BOTTOM_SPLIT} />
            <button
              className="bhead"
              aria-expanded={state.bottomOpen}
              onClick={() => state.setBottomOpen(!state.bottomOpen)}
            >
              <span>{p.bottom?.title}</span>
              {!!p.bottom?.count && <span className="err">{p.bottom.count}</span>}
              <span className="sp" />
              <ChevronUp className="i" aria-hidden="true" />
            </button>
            <div className="logs" data-region="bottom" ref={p.regionRef('bottom')} />
          </section>
        </div>
        <RightPanel tabs={tabs} rows={p.rows} regionRef={p.regionRef} panel={x.panel} />
      </div>
      <div className="desk-reserve" data-shell-area="window buttons" aria-hidden="true" />
      <button
        className={cn('scrim', state.drawer && 'on')}
        aria-label="Close navigation"
        tabIndex={-1}
        onClick={() => state.setDrawer(false)}
      />
      <CommandList open={state.palette} onOpenChange={state.setPalette} commands={commands} />
      <ShortcutsDialog open={keys} onClose={() => setKeys(false)} />
      <SettingsDialog
        section={settings}
        onSection={setSettings}
        name={p.account.label ?? 'Not signed in'}
        userId={x.userId}
        plan={x.plan}
        usage={x.usage}
        extensions={p.rows.map((r) => ({
          id: r.id,
          title: r.title,
          version: apps.find((a) => a.id === r.id)?.version ?? '',
          state: r.state,
        }))}
      />
    </>
  );
};
