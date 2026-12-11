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
  type Entry = { tab: TypedTab; set: (el: HTMLElement | null) => void };
  const nodes = new Map<string, { entry: Entry; el: HTMLElement }>();
  const entries = new Map<string, Entry>();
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
      .filter(({ entry }) => typeKeyOf(entry.tab) === key)
      .map(({ entry: { tab }, el }) => ({ key: tab.key, title: tab.title, node: el }));
  // One stable setter per mounted tab; the newest title wins, and a detached tab leaves no entry.
  const ref = (tab: TypedTab) => {
    const id = typedTabId(tab);
    const known = entries.get(id);
    if (known) {
      const renamed = known.tab.title !== tab.title;
      known.tab = tab;
      if (renamed && nodes.has(id)) queueMicrotask(emit);
      return known.set;
    }
    const entry: Entry = {
      tab,
      set: (el) => {
        if (el) (nodes.set(id, { entry, el }), entries.set(id, entry));
        else if (nodes.get(id)?.entry === entry) {
          nodes.delete(id);
          if (entries.get(id) === entry) entries.delete(id);
        }
        emit();
      },
    };
    entries.set(id, entry);
    return entry.set;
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
