import type { PageLink } from '@agentage/app';
import type { AppNavEntry, Discovery, ExtensionRow } from '@agentage/shell-core';
import type { NavItemView, NavRow } from '../frame/frame.types.js';
import { AppIcon } from './app-icon.js';
import { pageItems } from './page-items.js';

export type AppExtension = ExtensionRow & { app: NonNullable<ExtensionRow['app']> };

// The rows with an app, by `agentage.app.order`, then title.
export const appRows = (doc: Discovery | null): AppExtension[] =>
  (doc?.extensions ?? [])
    .filter((x): x is AppExtension => !!x.app)
    .sort(
      (a, b) =>
        (a.app.order ?? 1000) - (b.app.order ?? 1000) || a.app.title.localeCompare(b.app.title)
    );

export interface Here {
  id: string;
  page: string;
  // The pages the open app gave (setPages).
  pages: PageLink[];
}

// The declared items of a row; with none, the open app's pages when it has two or more.
const itemsOf = (x: AppExtension, here: Here): NavItemView[] | undefined => {
  const open = x.id === here.id;
  if (x.app.nav?.length) return groupedItems(x, here, x.app.nav);
  if (!open || here.pages.length < 2) return undefined;
  return viewsOf(x, here, here.pages);
};

type Link = PageLink & { icon?: string };

const viewsOf = (x: AppExtension, here: Here, links: Link[]): NavItemView[] =>
  pageItems(x.id, here.page, links).map((it, i) => ({
    ...it,
    current: x.id === here.id && it.current,
    icon: links[i]?.icon && <AppIcon name={links[i].icon} />,
  }));

// The manifest nav: flat items and groups; the current page is the longest owning path over all.
const groupedItems = (x: AppExtension, here: Here, nav: AppNavEntry[]): NavItemView[] => {
  const flat = nav.flatMap((e) => ('items' in e ? e.items : [e]));
  const views = viewsOf(x, here, flat);
  let at = 0;
  return nav.map((e) => {
    if (!('items' in e)) return views[at++]!;
    const group = views.slice(at, (at += e.items.length));
    return { title: e.title, href: '', group, current: false };
  });
};

const settingsOf = ({ id, app }: AppExtension) => {
  const path = app.settings?.path.replace(/^\/+|\/+$/g, '') ?? '';
  return { title: app.settings?.title ?? app.title, href: `/${id}${path && `/${path}`}` };
};

export const navRowsOf = (
  rows: AppExtension[],
  here: Here,
  states?: Record<string, { state: NonNullable<NavRow['state']>; at?: string }>
): NavRow[] =>
  rows.map((x) => ({
    ...states?.[x.id],
    id: x.id,
    title: x.app.title,
    href: `/${x.id}`,
    current: x.id === here.id,
    icon: <AppIcon name={x.app.icon} color={x.color} size="md" />,
    items: itemsOf(x, here),
    ...(x.app.pinned && { pinned: true }),
    ...(x.app.settings && { settings: settingsOf(x) }),
  }));
