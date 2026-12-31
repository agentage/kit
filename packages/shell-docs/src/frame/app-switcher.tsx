import { NavHeading, NavItem, NavList } from '@agentage/components/nav-list';
import { plainClick } from '@agentage/shell-core';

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
    <div data-region="switcher">
      <NavHeading id="docs-apps">Apps</NavHeading>
      <NavList aria-labelledby="docs-apps">
        {rows.map((r) => (
          <NavItem
            key={r.id}
            href={`/${r.id}`}
            current={r.id === current}
            onClick={(e) => {
              if (!plainClick(e)) return;
              e.preventDefault();
              onOpen(r.id);
            }}
          >
            {r.title}
          </NavItem>
        ))}
      </NavList>
    </div>
  ) : null;
