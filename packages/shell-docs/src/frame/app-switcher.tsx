import { NavRow, NavTree } from '@agentage/components/nav-tree';
import { SidebarGroup, SidebarGroupLabel } from '@agentage/components/sidebar';

export interface SwitchRow {
  id: string;
  title: string;
}

interface Props {
  rows: SwitchRow[];
  current: string;
  onOpen: (id: string) => void;
}

// With one app there is nothing to switch to: the switcher is not drawn.
export const AppSwitcher = ({ rows, current, onOpen }: Props) =>
  rows.length > 1 ? (
    <SidebarGroup data-region="switcher">
      <SidebarGroupLabel>Apps</SidebarGroupLabel>
      <NavTree aria-label="Apps">
        {rows.map((r) => (
          <NavRow key={r.id} selected={r.id === current} onClick={() => onOpen(r.id)}>
            {r.title}
          </NavRow>
        ))}
      </NavTree>
    </SidebarGroup>
  ) : null;
