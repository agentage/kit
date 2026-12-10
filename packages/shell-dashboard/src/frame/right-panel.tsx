import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@agentage/components/dropdown-menu';
import type { AsideKey, RegionName } from '@agentage/app';
import {
  Bell,
  ChevronsDown,
  Columns2,
  Info,
  Maximize2,
  Minimize2,
  Plus,
  ScanSearch,
  X,
} from 'lucide-react';
import type { ReactNode } from 'react';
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

// The right card: browser-like tabs; one aside region node stays mounted for the app's aside.
export const RightPanel = ({ tabs, rows, regionRef, panel }: Props) => {
  const cur = tabs.current;
  const full = tabs.mode === 'full';
  return (
    <aside
      className="insp panel"
      data-region="aside"
      data-aside-key={cur && cur.kind !== 'app' ? cur.kind : undefined}
      id="aside"
      aria-label="Side panel"
    >
      <Splitter {...ASIDE_SPLIT} />
      <div className="rhead phead">
        <DropdownMenu
          align="start"
          trigger={
            <button className="ib sm" aria-label="All tabs" title="All tabs">
              <ChevronsDown {...I} />
            </button>
          }
        >
          {tabs.tabs.map((t) => (
            <DropdownMenuItem key={t.id} onClick={() => tabs.select(t.id)}>
              {iconOf(t, rows)}
              {t.title}
            </DropdownMenuItem>
          ))}
          {tabs.tabs.length > 0 && <DropdownMenuSeparator />}
          <DropdownMenuItem onClick={tabs.closePanel}>Close all tabs</DropdownMenuItem>
        </DropdownMenu>
        <div className="tabs" role="tablist" aria-label="Side panel tabs">
          {tabs.tabs.map((t) => (
            <div className="tab" key={t.id} data-active={t.id === tabs.active || undefined}>
              <button
                role="tab"
                className="tabbtn"
                aria-selected={t.id === tabs.active}
                title={t.title}
                onClick={() => tabs.select(t.id)}
              >
                {iconOf(t, rows)}
                <span className="lbl">{t.title}</span>
              </button>
              <button
                className="tabx"
                aria-label={`Close ${t.title}`}
                title="Close tab"
                onClick={() => tabs.close(t.id)}
              >
                <X {...I} />
              </button>
            </div>
          ))}
          <DropdownMenu
            align="start"
            trigger={
              <button className="ib sm" aria-label="New tab" title="New tab">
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
        </div>
        <div className="ricons">
          <Tip
            label={full ? 'Restore' : 'Expand'}
            icon={full ? <Minimize2 {...I} /> : <Maximize2 {...I} />}
            pressed={full}
            onClick={() => tabs.setMode(full ? 'split' : 'full')}
          />
          <Tip
            label="Split view"
            icon={<Columns2 {...I} />}
            pressed={tabs.mode === 'split'}
            onClick={() => tabs.setMode(tabs.mode === 'split' ? 'solo' : 'split')}
          />
          <Tip label="Close panel" icon={<X {...I} />} onClick={tabs.closePanel} />
        </div>
      </div>
      <div className="rbody">
        <div className="abody" ref={regionRef('aside')} hidden={cur?.kind === 'app'} />
        {cur?.kind === 'app' && <AppTabBody tab={cur} panel={panel} />}
      </div>
    </aside>
  );
};
