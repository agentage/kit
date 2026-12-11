import type { PanelTabNode, PanelTabOptions, PanelTabSpec } from '@agentage/app';

// One open tab of an app's tab type; `key` tells tabs of one type apart.
export interface TypedTab {
  app: string;
  type: string;
  key: string;
  title: string;
}

// What the frame does on a port call: it owns the tab strip.
export interface TabStrip {
  open: (tab: TypedTab) => void;
  close: (app: string, type: string, key?: string) => void;
}

export const typeKeyOf = (t: { app: string; type: string }) => `${t.app}:${t.type}`;
export const typedTabId = (t: TypedTab) => `ext:${typeKeyOf(t)}:${t.key}`;

// The tab types the mounted apps registered and the body node of each open typed tab.
export const createPanelTabs = () => {
  let types: ReadonlyMap<string, PanelTabSpec> = new Map();
  const nodes = new Map<string, { tab: TypedTab; el: HTMLElement }>();
  const refs = new Map<string, (el: HTMLElement | null) => void>();
  const listeners = new Set<() => void>();
  let cache = new Map<string, readonly PanelTabNode[]>();
  let strip: TabStrip | null = null;
  const emit = () => ((cache = new Map()), listeners.forEach((fn) => fn()));
  const setTypes = (fn: (m: Map<string, PanelTabSpec>) => void) => {
    const next = new Map(types);
    fn(next);
    types = next;
    emit();
  };
  const read = (key: string): readonly PanelTabNode[] =>
    [...nodes.values()]
      .filter(({ tab }) => typeKeyOf(tab) === key)
      .map(({ tab, el }) => ({ key: tab.key, title: tab.title, node: el }));
  const ref = (tab: TypedTab) => {
    const id = typedTabId(tab);
    const set =
      refs.get(id) ??
      ((el: HTMLElement | null) => (el ? nodes.set(id, { tab, el }) : nodes.delete(id), emit()));
    refs.set(id, set);
    return set;
  };
  return {
    register: (key: string, spec: PanelTabSpec) => {
      setTypes((m) => m.set(key, spec));
      return () => setTypes((m) => m.get(key) === spec && m.delete(key));
    },
    nodes: (key: string) => cache.get(key) ?? (cache.set(key, read(key)), cache.get(key)!),
    subscribe: (fn: () => void) => (listeners.add(fn), () => void listeners.delete(fn)),
    types: () => types,
    ref,
    bind: (next: TabStrip) => ((strip = next), () => void (strip === next && (strip = null))),
    openTab: (app: string, type: string, o: PanelTabOptions = {}) => {
      const spec = types.get(typeKeyOf({ app, type }));
      if (!spec) return console.warn(`agentage shell: no tab type ${app}:${type} is mounted`);
      strip?.open({ app, type, key: o.key ?? '', title: o.title ?? spec.title });
    },
    closeTab: (app: string, type: string, key?: string) => strip?.close(app, type, key),
  };
};

export type PanelTabs = ReturnType<typeof createPanelTabs>;
