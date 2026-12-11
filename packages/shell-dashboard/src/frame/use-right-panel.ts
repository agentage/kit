import type { PanelTabs } from '@agentage/shell-core';
import { focusSoon } from './focus.js';
import { HIDE_RIGHT, SHOW_RIGHT } from './right-panel.js';
import { appTypes } from './tab-row.js';
import { useRightTabs } from './use-right-tabs.js';
import { useTypedTabs } from './use-typed-tabs.js';

interface Input {
  tab: string | null;
  setTab: (tab: string | null, push?: boolean) => void;
  seed?: string;
  typed: PanelTabs;
  // The open app's id.
  app?: string;
}

// The right panel's tabs and the frame actions on it; with no tab and no tab type it is not offered.
export const useRightPanel = ({ tab, setTab, seed, typed, app }: Input) => {
  const tabs = useRightTabs({ tab, setTab, seed });
  const types = useTypedTabs(tabs, typed, app);
  const own = appTypes(types, app);
  const details = !!app && types.has(`${app}:details`);
  const first = details ? 'details' : own[0]?.[0].slice(`${app}:`.length);
  const openFirst = () => app && first && typed.openTab(app, first);
  const toggleRight = () => {
    const opening = !tabs.open;
    tabs.toggle(openFirst);
    focusSoon(opening ? HIDE_RIGHT : SHOW_RIGHT);
  };
  const offered = tabs.tabs.length > 0 || own.length > 0;
  return {
    ...{ tabs, types, toggleRight: offered ? toggleRight : undefined },
    onDetails: details ? () => app && typed.openTab(app, 'details') : undefined,
  };
};
