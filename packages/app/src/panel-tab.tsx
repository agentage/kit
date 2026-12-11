import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { PanelTabNode } from './app.types.js';
import { AppBoundary } from './boundary.js';
import { useAppContext } from './context.js';

export interface PanelTabProps {
  // The tab type the app opens by: `openTab(type, { key })`.
  type: string;
  title: string;
  // Read once, when the type registers.
  icon?: ReactNode;
  // The body of one open tab; `key` and `title` are the ones `openTab` gave.
  children: (tab: { key: string; title: string }) => ReactNode;
}

const NONE: readonly PanelTabNode[] = [];

// A type of right panel tab: while the app is mounted the shell lists it in New tab and opens it.
export const PanelTab = ({ type, title, icon, children }: PanelTabProps) => {
  const { id, regions } = useAppContext();
  const key = `${id}:${type}`;
  useEffect(
    () => regions.tabs.register(key, { title, icon }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [regions, key, title]
  );
  const read = () => regions.tabs.nodes(key);
  const open = useSyncExternalStore(regions.tabs.subscribe, read, () => NONE);
  return open.map((tab) =>
    createPortal(
      <AppBoundary name={`${id} tab ${type}`}>
        {children({ key: tab.key, title: tab.title })}
      </AppBoundary>,
      tab.node,
      tab.key
    )
  );
};
