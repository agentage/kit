import type { PanelTabs } from '@agentage/shell-core';
import { focusSoon } from './focus.js';
import { HIDE_RIGHT, SHOW_RIGHT } from './right-panel.js';
import { INBOX, useRightTabs } from './use-right-tabs.js';
import { useTypedTabs } from './use-typed-tabs.js';

interface Input {
  tab: string | null;
  setTab: (tab: string | null, push?: boolean) => void;
  seed?: string;
  typed: PanelTabs;
  // The open app's id.
  app?: string;
}

// The right panel's tabs and the frame actions on it: Inbox, Details, show and hide.
export const useRightPanel = ({ tab, setTab, seed, typed, app }: Input) => {
  const tabs = useRightTabs({ tab, setTab, seed });
  const types = useTypedTabs(tabs, typed, app);
  const details = !!app && types.has(`${app}:details`);
  const openDetails = () => app && typed.openTab(app, 'details');
  const onInbox = () => tabs.add(INBOX);
  const toggleRight = () => {
    const opening = !tabs.open;
    tabs.toggle(details ? openDetails : onInbox);
    focusSoon(opening ? HIDE_RIGHT : SHOW_RIGHT);
  };
  return { tabs, types, onInbox, toggleRight, onDetails: details ? openDetails : undefined };
};
