import type { ActionItem } from '@agentage/app';
import { NavItem, NavList } from '@agentage/components/nav-list';

// The app's link actions as labeled rows at the bottom of the drawer: the top bar hides its actions on a phone.
export const DrawerLinks = ({ items }: { items: ActionItem[] }) => {
  const links = items.filter((it) => it.href && !it.disabled);
  if (!links.length) return null;
  return (
    <NavList aria-label="Links" className="docs-nav-links" data-region="links">
      {links.map((it) => (
        <NavItem key={it.label} href={it.href} icon={it.icon}>
          {it.label}
        </NavItem>
      ))}
    </NavList>
  );
};
