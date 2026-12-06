import type { NavSection } from '@agentage/app';
import { NavRow, NavTree } from '@agentage/components/nav-tree';
import { Fragment, useState } from 'react';
import { readSession, writeSession } from '../lib/session-store.js';
import { activeItem, filterNav, hasItem, isOpen } from '../route/nav.js';
import { trim } from '../route/tabs.js';

const KEY = 'ag.docs.nav';

// The groups the user opened or closed by hand, kept for this tab.
const readChoices = (): Record<string, boolean> => {
  try {
    const raw = JSON.parse(readSession(KEY) ?? '{}') as unknown;
    return raw && typeof raw === 'object' ? (raw as Record<string, boolean>) : {};
  } catch {
    return {};
  }
};

interface Props {
  // The href of a page of the open app: bare on the primary row where the host serves it (D5).
  href: (path: string) => string;
  groups: NavSection[];
  page: string;
  query: string;
  onNavigate: (href: string) => void;
}

// The navbar groups: the group of the active item is always open, the others follow the hand choice.
export const NavList = ({ href, groups, page, query, onNavigate }: Props) => {
  const [choices, setChoices] = useState(readChoices);
  const here = activeItem(groups, page);
  const searching = query.trim() !== '';
  const toggle = (g: NavSection, open: boolean) => {
    if (searching || hasItem(g, here)) return;
    const next = { ...choices, [g.title]: !open };
    setChoices(next);
    writeSession(KEY, JSON.stringify(next));
  };
  return (
    <NavTree aria-label="Documentation" data-region="nav">
      {filterNav(groups, query).map((g) => {
        const open = isOpen(g, here, choices, searching);
        return (
          <Fragment key={g.title}>
            <NavRow expanded={open} onToggle={() => toggle(g, open)}>
              {g.title}
            </NavRow>
            {open &&
              g.items.map((i) => (
                <NavRow
                  key={`${g.title}/${i.path}`}
                  depth={1}
                  selected={trim(i.path) === here}
                  onClick={() => onNavigate(href(i.path))}
                >
                  {i.title}
                </NavRow>
              ))}
          </Fragment>
        );
      })}
    </NavTree>
  );
};
