import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@agentage/components/dropdown-menu';
import type { AsideKey } from '@agentage/app';
import { Check, ChevronsDown, Plus } from 'lucide-react';
import type { NavRow } from './frame.types.js';
import { KEY_ICON, TabStrip, appTab, iconOf } from './tab-strip.js';
import { asideTab, type RightTabs } from './use-right-tabs.js';

const I = { className: 'i', 'aria-hidden': true } as const;
const KEYS: AsideKey[] = ['details', 'inspect', 'inbox'];

interface Props {
  tabs: RightTabs;
  rows: NavRow[];
}

// The tabs box of the right header: All tabs, the tab strip, New tab.
export const TabRow = ({ tabs, rows }: Props) => (
  <div className="rtabs" data-shell-area="tabs">
    <DropdownMenu
      align="start"
      trigger={
        <button className="ib" aria-label="All tabs">
          <ChevronsDown {...I} />
        </button>
      }
    >
      {tabs.tabs.map((t) => (
        <DropdownMenuItem
          key={t.id}
          aria-current={t.id === tabs.active ? 'true' : undefined}
          onClick={() => tabs.select(t.id)}
        >
          {iconOf(t, rows)}
          <span className="lbl">{t.title}</span>
          <Check className={`i mcheck${t.id === tabs.active ? '' : ' off'}`} aria-hidden="true" />
        </DropdownMenuItem>
      ))}
    </DropdownMenu>
    <TabStrip tabs={tabs} rows={rows} />
    <DropdownMenu
      align="start"
      trigger={
        <button className="ib" aria-label="New tab">
          <Plus {...I} />
        </button>
      }
    >
      {KEYS.map((k) => {
        const Icon = KEY_ICON[k];
        const t = asideTab(k);
        return (
          <DropdownMenuItem key={k} onClick={() => tabs.add(t)}>
            <Icon {...I} />
            {t.title}
          </DropdownMenuItem>
        );
      })}
      <DropdownMenuSeparator />
      {rows.map((r) => (
        <DropdownMenuItem key={r.id} onClick={() => tabs.add(appTab(r))}>
          {r.icon}
          {r.title}
        </DropdownMenuItem>
      ))}
    </DropdownMenu>
  </div>
);
