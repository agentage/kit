import { NavItem, NavList } from '@agentage/components/nav-list';
import { activeItem, filterNav, type NavSection } from '../route/nav.js';
import { useNavOpen } from '../route/nav-open.js';
import { trim } from '../route/tabs.js';
import { plainClick } from './plain-click.js';

interface Props {
  // The href of a page of the open app: bare on the primary row where the host serves it (D5).
  href: (path: string) => string;
  groups: NavSection[];
  page: string;
  query: string;
  // One key per site and app: the open groups are kept under it.
  storeKey: string;
  onNavigate: (href: string) => void;
}

// The navbar groups as dashboard rows: a group row with a chevron, then its pages one level in.
export const DocsNav = ({ href, groups, page, query, storeKey, onNavigate }: Props) => {
  const searching = query.trim() !== '';
  const active = activeItem(groups, page);
  const { isOpen, setOpen } = useNavOpen({ storeKey, groups, active, page, searching });
  const shown = filterNav(groups, query);
  if (!shown.length)
    return searching ? <p className="docs-nav-empty">No pages match "{query.trim()}".</p> : null;
  return (
    <NavList aria-label="Pages" data-region="groups">
      {shown.flatMap((g) => {
        const open = !g.title || isOpen(g.title);
        const head = g.title && (
          <NavItem
            key={g.title}
            expanded={open}
            onExpandedChange={(next) => setOpen(g.title, next)}
            onClick={() => setOpen(g.title, !open)}
          >
            {g.title}
          </NavItem>
        );
        const rows = g.items.map((i) => (
          <NavItem
            key={`${g.title}/${i.path}`}
            depth={g.title ? 1 : 0}
            href={href(i.path)}
            current={trim(i.path) === active}
            onClick={(e) => {
              if (!plainClick(e)) return;
              e.preventDefault();
              onNavigate(href(i.path));
            }}
          >
            {i.title}
          </NavItem>
        ));
        return [head, ...(open ? rows : [])];
      })}
    </NavList>
  );
};
