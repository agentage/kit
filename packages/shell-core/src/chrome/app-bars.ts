import type { BottomBar, NavSection, PageLink } from '@agentage/app';
import { useSyncExternalStore } from 'react';

interface AppBars {
  pages: PageLink[];
  bottom: BottomBar | null;
  section: NavSection | null;
  nav: NavSection[] | null;
}

const NONE: AppBars = { pages: [], bottom: null, section: null, nav: null };

const same = (a: PageLink[], b: PageLink[]) =>
  a.length === b.length && a.every((p, i) => p.title === b[i]?.title && p.path === b[i]?.path);

const sameSection = (a: NavSection | null, b: NavSection | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.title === b.title &&
    a.items.length === b.items.length &&
    a.items.every(
      (x, i) =>
        x.title === b.items[i]?.title && x.path === b.items[i]?.path && x.icon === b.items[i]?.icon
    ));

const sameNav = (a: NavSection[] | null, b: NavSection[] | null) =>
  a === b ||
  (!!a && !!b && a.length === b.length && a.every((g, i) => sameSection(g, b[i] ?? null)));

// What each app gave for the frame bars (title page menu, bottom bar), kept per app id.
export const createAppBars = () => {
  let byId: ReadonlyMap<string, AppBars> = new Map();
  const listeners = new Set<() => void>();
  const set = (id: string, part: Partial<AppBars>) => {
    const next = new Map(byId);
    next.set(id, { ...(byId.get(id) ?? NONE), ...part });
    byId = next;
    listeners.forEach((fn) => fn());
  };
  return {
    setPages: (id: string, pages: PageLink[]) => {
      if (!same(byId.get(id)?.pages ?? NONE.pages, pages)) set(id, { pages });
    },
    setSection: (id: string, section: NavSection | null) => {
      if (!sameSection(byId.get(id)?.section ?? null, section)) set(id, { section });
    },
    setNav: (id: string, nav: NavSection[] | null) => {
      if (!sameNav(byId.get(id)?.nav ?? null, nav)) set(id, { nav });
    },
    setBottom: (id: string, bottom: BottomBar | null) => set(id, { bottom }),
    snapshot: () => byId,
    subscribe: (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn)),
  };
};

export type AppBarsStore = ReturnType<typeof createAppBars>;

export const useAppBars = (bars: AppBarsStore, id: string): AppBars =>
  useSyncExternalStore(bars.subscribe, bars.snapshot, bars.snapshot).get(id) ?? NONE;
