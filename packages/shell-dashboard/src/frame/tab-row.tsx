import {
  DropdownMenu,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from '@agentage/components/dropdown-menu';
import { Bell, Check, ChevronsDown, Plus } from 'lucide-react';
import { TabStrip, iconOf, type TabTypes } from './tab-strip.js';
import { INBOX, type RightTabs } from './use-right-tabs.js';
import { typedTab } from './use-typed-tabs.js';

const I = { className: 'i', 'aria-hidden': true } as const;

interface Props {
  tabs: RightTabs;
  // The tab types of the open app (`PanelTab`), listed in New tab.
  types?: TabTypes;
  app?: string;
  onType?: (type: string) => void;
}

const appTypes = (types: TabTypes | undefined, app: string | undefined) =>
  [...(types ?? [])].filter(([k]) => app && k.startsWith(`${app}:`));

// The tabs box of the right header: All tabs, the tab strip, New tab.
export const TabRow = ({ tabs, types, app, onType }: Props) => (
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
          {iconOf(t, types)}
          <span className="lbl">{t.title}</span>
          <Check className={`i mcheck${t.id === tabs.active ? '' : ' off'}`} aria-hidden="true" />
        </DropdownMenuItem>
      ))}
    </DropdownMenu>
    <TabStrip tabs={tabs} types={types} />
    <DropdownMenu
      align="start"
      trigger={
        <button className="ib" aria-label="New tab">
          <Plus {...I} />
        </button>
      }
    >
      <DropdownMenuItem onClick={() => tabs.add(INBOX)}>
        <Bell {...I} />
        Inbox
      </DropdownMenuItem>
      {appTypes(types, app).length > 0 && <DropdownMenuSeparator />}
      {appTypes(types, app).map(([k, spec]) => {
        const type = k.slice(k.indexOf(':') + 1);
        return (
          <DropdownMenuItem key={k} onClick={() => onType?.(type)}>
            {iconOf(typedTab({ app: app ?? '', type, key: '', title: spec.title }), types)}
            {spec.title}
          </DropdownMenuItem>
        );
      })}
    </DropdownMenu>
  </div>
);
