import type { RegionHost, RegionInfo, RegionName } from '@agentage/app';
import { createPanelTabs, type PanelTabs } from '../chrome/panel-tabs.js';
import { createPopups, type Popups } from '../chrome/popups.js';

export type ShellRegions = RegionHost & {
  ref: (name: RegionName) => (el: HTMLElement | null) => void;
  // The info of the mounted `Region` of that name; undefined while none is mounted.
  info: (name: RegionName) => RegionInfo | undefined;
  popups: Popups;
  tabs: PanelTabs;
};

// The frame's region nodes, popups and typed tabs; apps reach them through Region, Popup, PanelTab.
export const createRegionHost = (): ShellRegions => {
  const nodes = new Map<RegionName, HTMLElement>();
  let infos: ReadonlyMap<RegionName, RegionInfo> = new Map();
  const listeners = new Set<() => void>();
  const refs = new Map<RegionName, (el: HTMLElement | null) => void>();
  const emit = () => listeners.forEach((fn) => fn());
  const setInfo = (fn: (m: Map<RegionName, RegionInfo>) => void) => {
    const next = new Map(infos);
    fn(next);
    infos = next;
    emit();
  };
  const ref = (name: RegionName) => {
    const set =
      refs.get(name) ??
      ((el: HTMLElement | null) => (el ? nodes.set(name, el) : nodes.delete(name), emit()));
    refs.set(name, set);
    return set;
  };
  return {
    node: (name) => nodes.get(name) ?? null,
    // A remount of the next app registers before the old one leaves: only the same info is removed.
    register: (name, info) => {
      const own = { ...info };
      setInfo((m) => m.set(name, own));
      return () => setInfo((m) => m.get(name) === own && m.delete(name));
    },
    info: (name) => infos.get(name),
    subscribe: (fn) => (listeners.add(fn), () => void listeners.delete(fn)),
    ref,
    popups: createPopups(),
    tabs: createPanelTabs(),
  };
};
