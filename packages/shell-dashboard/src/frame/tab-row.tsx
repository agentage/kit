import { DropdownMenu, DropdownMenuItem } from '@agentage/components/dropdown-menu';
import { IconButton } from '@agentage/components/icon-button';
import { Check, ChevronsDown } from 'lucide-react';
import { NewTab } from './new-tab.js';
import { TabStrip, iconOf, type TabTypes } from './tab-strip.js';
import type { RightTabs } from './use-right-tabs.js';

const I = { className: 'i', 'aria-hidden': true } as const;

interface Props {
  tabs: RightTabs;
  // The tab types of the open app (`PanelTab`), offered by the "+".
  types?: TabTypes;
  app?: string;
  onType?: (type: string) => void;
}

export const appTypes = (types: TabTypes | undefined, app: string | undefined) =>
  [...(types ?? [])].filter(([k]) => app && k.startsWith(`${app}:`));

// The tabs box of the right header: All tabs, the tab strip, the "+" (see NewTab).
export const TabRow = ({ tabs, types, app, onType }: Props) => (
  <div className="rtabs" data-shell-area="tabs">
    <DropdownMenu
      align="start"
      trigger={
        <IconButton
          className="ib"
          label="All tabs"
          icon={<ChevronsDown {...I} />}
          tooltip={false}
          onClick={() => undefined}
        />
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
    <NewTab tabs={tabs} own={appTypes(types, app)} types={types} app={app ?? ''} onType={onType} />
  </div>
);
