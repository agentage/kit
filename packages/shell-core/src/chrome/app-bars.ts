import type { ActionItem, PageLink } from '@agentage/app';
import { useSyncExternalStore } from 'react';
import { sameActions, samePages } from './same.js';

interface AppBars {
  pages: PageLink[];
  actions: ActionItem[] | null;
}

const NONE: AppBars = { pages: [], actions: null };

// What each app gave for the frame bars (the page select, the page commands), kept per app id.
// An equal call changes nothing, so an app may call each setter on every render.
export const createAppBars = () => {
  let byId: ReadonlyMap<string, AppBars> = new Map();
  const listeners = new Set<() => void>();
  const emit = () => listeners.forEach((fn) => fn());
  const set = (id: string, part: Partial<AppBars>) => {
    const next = new Map(byId);
    next.set(id, { ...(byId.get(id) ?? NONE), ...part });
    byId = next;
    emit();
  };
  return {
    setPages: (id: string, pages: PageLink[] | null) => {
      if (!samePages(byId.get(id)?.pages ?? NONE.pages, pages ?? []))
        set(id, { pages: pages ?? [] });
    },
    // Equal items keep their place; only the handlers move to the newest ones, with no render.
    setActions: (id: string, items: ActionItem[] | null) => {
      const kept = byId.get(id)?.actions ?? null;
      if (!sameActions(kept, items))
        return set(id, { actions: items && items.map((x) => ({ ...x })) });
      items?.forEach((x, i) => kept && (kept[i]!.onSelect = x.onSelect));
    },
    // The app closed: everything it gave goes.
    clear: (id: string) => {
      if (!byId.has(id)) return;
      const next = new Map(byId);
      next.delete(id);
      byId = next;
      emit();
    },
    snapshot: () => byId,
    subscribe: (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn)),
  };
};

export type AppBarsStore = ReturnType<typeof createAppBars>;

export const useAppBars = (bars: AppBarsStore, id: string): AppBars =>
  useSyncExternalStore(bars.subscribe, bars.snapshot, bars.snapshot).get(id) ?? NONE;
