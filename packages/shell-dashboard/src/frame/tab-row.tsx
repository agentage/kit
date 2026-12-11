import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@agentage/components/dropdown-menu';
import type { AsideKey } from '@agentage/app';
import { Check, ChevronsDown, PanelRight, Plus } from 'lucide-react';
import type { NavRow } from './frame.types.js';
import { KEY_ICON, TabStrip, appTab, iconOf, type TabTypes } from './tab-strip.js';
import { asideTab, type RightTabs } from './use-right-tabs.js';

const I = { className: 'i', 'aria-hidden': true } as const;
const KEYS: AsideKey[] = ['details', 'inspect', 'inbox'];

interface Props {
  tabs: RightTabs;
  rows: NavRow[];
  // The tab types of the open app (`PanelTab`), listed in New tab.
  types?: TabTypes;
  app?: string;
  onType?: (type: string) => void;
}

const appTypes = (types: TabTypes | undefined, app: string | undefined) =>
  [...(types ?? [])].filter(([k]) => app && k.startsWith(`${app}:`));

// The tabs box of the right header: All tabs, the tab strip, New tab.
export const TabRow = ({ tabs, rows, types, app, onType }: Props) => (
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
          {iconOf(t, rows, types)}
          <span className="lbl">{t.title}</span>
          <Check className={`i mcheck${t.id === tabs.active ? '' : ' off'}`} aria-hidden="true" />
        </DropdownMenuItem>
      ))}
    </DropdownMenu>
    <TabStrip tabs={tabs} rows={rows} types={types} />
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
      {appTypes(types, app).length > 0 && <DropdownMenuSeparator />}
      {appTypes(types, app).map(([k, spec]) => (
        <DropdownMenuItem key={k} onClick={() => onType?.(k.slice(k.indexOf(':') + 1))}>
          {spec.icon ?? <PanelRight {...I} />}
          {spec.title}
        </DropdownMenuItem>
      ))}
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
