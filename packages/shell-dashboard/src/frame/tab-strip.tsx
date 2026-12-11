import type { PanelTabSpec } from '@agentage/app';
import { Bell, Info, PanelRight, ScanSearch, X } from 'lucide-react';
import type { KeyboardEvent, ReactNode } from 'react';
import { focusSoon } from './focus.js';
import type { NavRow, RightTab } from './frame.types.js';
import type { RightTabs } from './use-right-tabs.js';

const I = { className: 'i', 'aria-hidden': true } as const;
export const KEY_ICON = { details: Info, inspect: ScanSearch, inbox: Bell } as const;

export type TabTypes = ReadonlyMap<string, PanelTabSpec>;

export const iconOf = (t: RightTab, rows: NavRow[], types?: TabTypes): ReactNode => {
  if (t.kind === 'app') return rows.find((r) => r.id === t.app)?.icon;
  if (t.kind === 'typed') return types?.get(`${t.app}:${t.type}`)?.icon ?? <PanelRight {...I} />;
  const Icon = KEY_ICON[t.kind];
  return <Icon {...I} />;
};

export const appTab = (row: Pick<NavRow, 'id' | 'title'>): RightTab => ({
  id: `app:${row.id}`,
  kind: 'app',
  title: row.title,
  app: row.id,
});

export const tabId = (t: RightTab) => `rtab-${t.id.replace(/[^a-z0-9-]/gi, '-')}`;

// The tab strip (WAI tabs, automatic activation): one Tab stop, arrows, Home, End, Delete closes.
export const TabStrip = ({
  tabs,
  rows,
  types,
}: {
  tabs: RightTabs;
  rows: NavRow[];
  types?: TabTypes;
}) => {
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
    <div className="tabs" role="tablist" aria-label="Side panel tabs">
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
            {iconOf(t, rows, types)}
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
