import type { NavSection } from '@agentage/app';
import { trim } from './tabs.js';

// The links of the primary row are bare (D5): the shell app passes '' as the id, `/` on its home.
export const hrefOf = (id: string, path: string) => {
  const rel = trim(path);
  if (!id) return rel ? `/${rel}` : '/';
  return rel ? `/${id}/${rel}` : `/${id}`;
};

// A nav item owns the page when it equals it or is a folder above it; '' only on an exact match.
const owns = (path: string, page: string) =>
  path === page || (path !== '' && page.startsWith(`${path}/`));

// The path of the current nav item: the longest owning path over every group, else null.
export const activeItem = (groups: NavSection[], page: string): string | null => {
  const here = trim(page);
  const paths = groups.flatMap((g) => g.items.map((i) => trim(i.path)));
  return paths.filter((p) => owns(p, here)).sort((a, b) => b.length - a.length)[0] ?? null;
};

// The items whose title has the text (any case); a group with no hit is dropped.
export const filterNav = (groups: NavSection[], text: string): NavSection[] => {
  const needle = text.trim().toLowerCase();
  if (!needle) return groups;
  return groups
    .map((g) => ({ ...g, items: g.items.filter((i) => i.title.toLowerCase().includes(needle)) }))
    .filter((g) => g.items.length > 0);
};

export const hasItem = (group: NavSection, path: string | null) =>
  path !== null && group.items.some((i) => trim(i.path) === path);

// The group that holds the active item is open; a hand choice only decides the other groups.
export const isOpen = (
  group: NavSection,
  active: string | null,
  choices: Record<string, boolean>,
  searching: boolean
) => searching || hasItem(group, active) || (choices[group.title] ?? false);
