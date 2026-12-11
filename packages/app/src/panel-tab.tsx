import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { PanelTabNode } from './app.types.js';
import { AppBoundary } from './boundary.js';
import { useAppContext } from './context.js';

// The body of one open tab; `key` and `title` are the ones `openTab` gave.
type Body = (tab: { key: string; title: string }) => ReactNode;

// `details` is built in: the shell gives its title and icon. Any other type names its own.
export type PanelTabProps<T extends string = string> =
  | { type: 'details'; title?: never; icon?: never; children: Body }
  | {
      type: T & (T extends 'details' ? never : unknown);
      title: string;
      icon?: ReactNode;
      children: Body;
    };

const DETAILS_TITLE = 'Details';
const NONE: readonly PanelTabNode[] = [];

// A type of right panel tab: while the app is mounted the shell lists it in New tab and opens it.
export const PanelTab = <T extends string>({ type, title, icon, children }: PanelTabProps<T>) => {
  const { id, regions } = useAppContext();
  const key = `${id}:${type}`;
  const name = type === 'details' ? DETAILS_TITLE : (title ?? type);
  useEffect(
    () => regions.tabs.register(key, { title: name, icon }),
    // The icon is read once, when the type registers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [regions, key, name]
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
