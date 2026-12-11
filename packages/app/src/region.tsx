import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { RegionName } from './app.types.js';
import { AppBoundary } from './boundary.js';
import { useAppContext } from './context.js';

// `bottom` names its bar: the shell shows the bar with the title and count while it is mounted.
export type RegionProps =
  | { name: 'bottom'; title: string; count?: number; children: ReactNode }
  | { name: Exclude<RegionName, 'bottom'>; title?: never; count?: never; children: ReactNode };

// Renders children into a frame region (a portal), so the app keeps one React tree and one state.
export const Region = ({ name, title, count, children }: RegionProps) => {
  const { id, regions } = useAppContext();
  useEffect(() => regions.register(name, { title, count }), [regions, name, title, count]);
  const read = () => regions.node(name);
  const node = useSyncExternalStore(regions.subscribe, read, () => null);
  if (!node) return null;
  return createPortal(<AppBoundary name={`${id} ${name}`}>{children}</AppBoundary>, node);
};
