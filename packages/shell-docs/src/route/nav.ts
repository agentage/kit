import type { AppNavEntry } from '@agentage/shell-core';
import { trim } from './tabs.js';

export interface NavSection {
  // The place of the group in the nav: the key of its state, so two groups of one title stay apart.
  id: string;
  title: string;
  items: { title: string; path: string }[];
}

// The groups of the manifest nav; flat items gather in one group with no title (drawn with no group row).
export const sectionsOf = (nav: AppNavEntry[] | undefined): NavSection[] => {
  const out: NavSection[] = [];
  for (const e of nav ?? []) {
    const id = `g${out.length}`;
    if ('items' in e) out.push({ id, title: e.title, items: e.items });
    else if (out.at(-1)?.title === '') out.at(-1)!.items.push(e);
    else out.push({ id, title: '', items: [e] });
  }
  return out;
};

// Every path the manifest declares; the shell shows not-found for an app page outside it.
export const declaredPaths = (nav: AppNavEntry[] | undefined): Set<string> =>
  new Set(sectionsOf(nav).flatMap((g) => g.items.map((i) => trim(i.path))));

interface PageDecl {
  nav?: AppNavEntry[];
  pages?: string[];
}

// Whether the open page is a page of the app. With `pages`: the root, the nav paths and the entries (`/a/*` = each path below a/).
// Without it only a primary app that has a nav is checked, against the nav; the root always opens. The server answers the same set.
export const knownPage = (app: PageDecl, primary: boolean, page: string): boolean => {
  const here = trim(page);
  if (here === '') return true;
  if (!app.pages) return !primary || !app.nav?.length || declaredPaths(app.nav).has(here);
  if (declaredPaths(app.nav).has(here)) return true;
  return app.pages.some((entry) => {
    const base = trim(entry.endsWith('/*') ? entry.slice(0, -2) : entry);
    return entry.endsWith('/*') ? here.startsWith(`${base}${base && '/'}`) : here === base;
  });
};

// A nav item owns the page when it equals it or is a folder above it; '' only on an exact match.
const owns = (path: string, page: string) =>
  path === page || (path !== '' && page.startsWith(`${path}/`));

// The path of the current nav item: the longest owning path over every group, else null.
export const activeItem = (groups: NavSection[], page: string | null): string | null => {
  if (page === null) return null;
  const here = trim(page);
  const paths = groups.flatMap((g) => g.items.map((i) => trim(i.path)));
  return paths.filter((p) => owns(p, here)).sort((a, b) => b.length - a.length)[0] ?? null;
};

// The groups with a hit: a group whose title has the text keeps all its items (any case).
export const filterNav = (groups: NavSection[], text: string): NavSection[] => {
  const needle = text.trim().toLowerCase();
  if (!needle) return groups;
  const has = (value: string) => value.toLowerCase().includes(needle);
  return groups.flatMap((g) => {
    const items = has(g.title) ? g.items : g.items.filter((i) => has(i.title));
    return items.length ? [{ ...g, items }] : [];
  });
};

export const hasItem = (group: NavSection, path: string | null) =>
  path !== null && group.items.some((i) => trim(i.path) === path);
