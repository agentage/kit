import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@agentage/components/dropdown-menu';
import type { AsideKey, RegionName } from '@agentage/app';
import {
  Bell,
  Check,
  ChevronsDown,
  Info,
  Maximize2,
  Minimize2,
  PanelRight,
  Plus,
  ScanSearch,
  X,
} from 'lucide-react';
import type { KeyboardEvent, ReactNode } from 'react';
import { focusSoon } from './focus.js';
import type { NavRow, RightTab } from './frame.types.js';
import { Tip } from './left-rows.js';
import { ASIDE_SPLIT, Splitter } from './splitter.js';
import { asideTab, type RightTabs } from './use-right-tabs.js';

const I = { className: 'i', 'aria-hidden': true } as const;
const KEY_ICON = { details: Info, inspect: ScanSearch, inbox: Bell } as const;
const KEYS: AsideKey[] = ['details', 'inspect', 'inbox'];

interface Props {
  tabs: RightTabs;
  rows: NavRow[];
  regionRef: (name: RegionName) => (el: HTMLElement | null) => void;
  panel?: (app: string) => ReactNode;
}

const iconOf = (t: RightTab, rows: NavRow[]): ReactNode => {
  if (t.kind === 'app') return rows.find((r) => r.id === t.app)?.icon;
  const Icon = KEY_ICON[t.kind];
  return <Icon {...I} />;
};

export const appTab = (row: Pick<NavRow, 'id' | 'title'>): RightTab => ({
  id: `app:${row.id}`,
  kind: 'app',
  title: row.title,
  app: row.id,
});

const AppTabBody = ({ tab, panel }: { tab: RightTab; panel?: (app: string) => ReactNode }) => (
  <div className="rapp" data-app-tab={tab.app}>
    {panel?.(tab.app ?? '') ?? (
      <p className="muted rplace">{tab.title} shows here when the app gives a side panel view.</p>
    )}
  </div>
);

const tabId = (t: RightTab) => `rtab-${t.id.replace(/[^a-z0-9-]/gi, '-')}`;
const NO_ASIDE = 'No details for this page';

// The tab strip (WAI tabs, automatic activation): one Tab stop, arrows, Home, End, Delete closes.
const TabStrip = ({ tabs, rows }: { tabs: RightTabs; rows: NavRow[] }) => {
  const focusTab = (t: RightTab | undefined) =>
    t && requestAnimationFrame(() => document.getElementById(tabId(t))?.focus());
  const onKey = (e: KeyboardEvent, i: number) => {
    const list = tabs.tabs;
    const to = (n: number) => {
      const t = list[(n + list.length) % list.length]!;
      tabs.select(t.id);
      focusTab(t);
    };
    if (e.key === 'ArrowRight') to(i + 1);
    else if (e.key === 'ArrowLeft') to(i - 1);
    else if (e.key === 'Home') to(0);
    else if (e.key === 'End') to(list.length - 1);
    else if (e.key === 'Delete') closeAt(i);
    else return;
    e.preventDefault();
  };
  const closeAt = (i: number) => {
    const list = tabs.tabs;
    const next = list[i + 1] ?? list[i - 1];
    tabs.close(list[i]!.id);
    if (next) focusTab(next);
    else focusSoon('.chead [aria-label="Show side panel"]');
  };
  return (
    <div className="tabs" data-shell-area="tabs" role="tablist" aria-label="Side panel tabs">
      {tabs.tabs.map((t, i) => {
        const on = t.id === tabs.active;
        return (
          <button
            key={t.id}
            id={tabId(t)}
            role="tab"
            className="tab"
            aria-selected={on}
            aria-controls="rpanel"
            aria-keyshortcuts="Delete"
            tabIndex={on ? 0 : -1}
            data-active={on || undefined}
            title={t.title}
            onClick={() => tabs.select(t.id)}
            onKeyDown={(e) => onKey(e, i)}
          >
            {iconOf(t, rows)}
            <span className="lbl">{t.title}</span>
            {/* Mouse only: the keyboard closes the focused tab with Delete (aria-keyshortcuts). */}
            <span
              className="tabx"
              aria-hidden="true"
              onClick={(e) => (e.stopPropagation(), closeAt(i))}
            >
              <X className="i sm" />
            </span>
          </button>
        );
      })}
    </div>
  );
};

// The right card: tabs over one tab panel; one aside region node stays mounted for the app's aside.
export const RightPanel = ({ tabs, rows, regionRef, panel }: Props) => {
  const cur = tabs.current;
  const full = tabs.mode === 'full';
  const hide = () => (tabs.closePanel(), focusSoon('.chead [aria-label="Show side panel"]'));
  return (
    <aside
      className="insp panel"
      data-aside-key={cur && cur.kind !== 'app' ? cur.kind : undefined}
      id="aside"
      aria-label="Side panel"
    >
      <Splitter {...ASIDE_SPLIT} />
      <div className="rhead phead" data-shell-area="tab row">
        <DropdownMenu
          align="start"
          trigger={
            <button className="ib" aria-label="All tabs">
              <ChevronsDown {...I} />
            </button>
          }
        >
          {tabs.tabs.map((t) => (
            <DropdownMenuItem
              key={t.id}
              aria-current={t.id === tabs.active ? 'true' : undefined}
              onClick={() => tabs.select(t.id)}
            >
              {iconOf(t, rows)}
              <span className="lbl">{t.title}</span>
              <Check
                className={`i mcheck${t.id === tabs.active ? '' : ' off'}`}
                aria-hidden="true"
              />
            </DropdownMenuItem>
          ))}
        </DropdownMenu>
        <TabStrip tabs={tabs} rows={rows} />
        <DropdownMenu
          align="start"
          trigger={
            <button className="ib" aria-label="New tab">
              <Plus {...I} />
            </button>
          }
        >
          {KEYS.map((k) => {
            const Icon = KEY_ICON[k];
            const t = asideTab(k);
            return (
              <DropdownMenuItem key={k} onClick={() => tabs.add(t)}>
                <Icon {...I} />
                {t.title}
              </DropdownMenuItem>
            );
          })}
          <DropdownMenuSeparator />
          {rows.map((r) => (
            <DropdownMenuItem key={r.id} onClick={() => tabs.add(appTab(r))}>
              {r.icon}
              {r.title}
            </DropdownMenuItem>
          ))}
        </DropdownMenu>
        <span className="sp" />
        <div className="ricons" data-shell-area="panel buttons">
          <Tip
            label={full ? 'Restore' : 'Expand'}
            icon={full ? <Minimize2 {...I} /> : <Maximize2 {...I} />}
            onClick={() => tabs.setMode(full ? 'split' : 'full')}
          />
          <Tip label="Hide side panel" icon={<PanelRight {...I} />} onClick={hide} />
        </div>
      </div>
      <div
        className="rbody"
        id="rpanel"
        role="tabpanel"
        aria-labelledby={cur ? tabId(cur) : undefined}
      >
        <div
          className="abody"
          data-region="aside"
          ref={regionRef('aside')}
          hidden={cur?.kind === 'app'}
        />
        {(cur?.kind === 'details' || cur?.kind === 'inspect') && (
          <p className="muted rplace noaside">{NO_ASIDE}</p>
        )}
        {cur?.kind === 'app' && <AppTabBody tab={cur} panel={panel} />}
      </div>
    </aside>
  );
};
