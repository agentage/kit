import type { PanelTabSpec } from '@agentage/app';
import { Bell, Info, PanelRight, X } from 'lucide-react';
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { focusSoon } from './focus.js';
import type { RightTab } from './frame.types.js';
import type { RightTabs } from './use-right-tabs.js';

const I = { className: 'i', 'aria-hidden': true } as const;
export type TabTypes = ReadonlyMap<string, PanelTabSpec>;

// The shell draws the icon of its Inbox and of the built-in Details type.
export const iconOf = (t: RightTab, types?: TabTypes): ReactNode => {
  if (t.kind === 'inbox') return <Bell {...I} />;
  if (t.type === 'details') return <Info {...I} />;
  return types?.get(`${t.app}:${t.type}`)?.icon ?? <PanelRight {...I} />;
};

export const tabId = (t: RightTab) => `rtab-${t.id.replace(/[^a-z0-9-]/gi, '-')}`;

// The tab strip (WAI tabs, automatic activation): one Tab stop, arrows, Home, End, Delete closes.
export const TabStrip = ({ tabs, types }: { tabs: RightTabs; types?: TabTypes }) => {
  const strip = useRef<HTMLDivElement>(null);
  // The strip scrolls; the active tab is always in view.
  useEffect(() => {
    const el = strip.current?.querySelector<HTMLElement>('[data-active]');
    el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  }, [tabs.active, tabs.tabs.length]);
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
    else focusSoon('.chead [aria-label="Show right panel"]');
  };
  return (
    <div className="tabs" role="tablist" aria-label="Right panel tabs" ref={strip}>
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
            {iconOf(t, types)}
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
