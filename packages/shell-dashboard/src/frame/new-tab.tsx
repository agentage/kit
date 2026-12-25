import type { PanelTabSpec } from '@agentage/app';
import { DropdownMenu, DropdownMenuItem } from '@agentage/components/dropdown-menu';
import { IconButton } from '@agentage/components/icon-button';
import { Plus } from 'lucide-react';
import { focusSoon } from './focus.js';
import { iconOf, tabId, type TabTypes } from './tab-strip.js';
import type { RightTabs } from './use-right-tabs.js';
import { typedTab } from './use-typed-tabs.js';

const I = { className: 'i', 'aria-hidden': true } as const;

interface Props {
  tabs: RightTabs;
  // The open app's tab types, keyed `{app}:{type}`.
  own: [string, PanelTabSpec][];
  types?: TabTypes;
  app: string;
  onType?: (type: string) => void;
}

const typeOf = (key: string) => key.slice(key.indexOf(':') + 1);

const plus = (label: string, onClick: () => void) => (
  <IconButton
    className="ib"
    label={label}
    icon={<Plus {...I} />}
    tooltip={false}
    onClick={onClick}
  />
);

// One tab type needs no menu: the button opens it, and leaves while that tab is in the strip.
const OpenOnly = ({ tabs, own, app, onType }: Props) => {
  const [key, spec] = own[0]!;
  const type = typeOf(key);
  const tab = typedTab({ app, type, key: '', title: spec.title });
  if (tabs.tabs.some((t) => t.id === tab.id)) return null;
  return plus(`Open ${spec.title}`, () => (onType?.(type), focusSoon(`#${tabId(tab)}`)));
};

const TypeMenu = ({ own, types, app, onType }: Props) => (
  <DropdownMenu align="start" trigger={plus('New tab', () => undefined)}>
    {own.map(([k, spec]) => {
      const type = typeOf(k);
      return (
        <DropdownMenuItem key={k} onClick={() => onType?.(type)}>
          {iconOf(typedTab({ app, type, key: '', title: spec.title }), types)}
          {spec.title}
        </DropdownMenuItem>
      );
    })}
  </DropdownMenu>
);

// The "+" of the tabs box; nothing when the app has no tab type.
export const NewTab = (p: Props) => {
  if (!p.own.length) return null;
  return p.own.length === 1 ? <OpenOnly {...p} /> : <TypeMenu {...p} />;
};
