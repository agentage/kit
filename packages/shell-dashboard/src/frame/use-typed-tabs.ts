import type { PanelTabSpec } from '@agentage/app';
import { typedTabId, typeKeyOf, type PanelTabs, type TypedTab } from '@agentage/shell-core';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { RightTab } from './frame.types.js';
import type { RightTabs, Strip } from './use-right-tabs.js';

// The typed tabs of an app that left, and the one of them that was active.
export interface Parked {
  tabs: RightTab[];
  active: string | null;
}

export const typedTab = (t: TypedTab): RightTab => ({
  id: typedTabId(t),
  kind: 'typed',
  title: t.title,
  app: t.app,
  type: t.type,
  key: t.key,
});

export const asTyped = (t: RightTab): TypedTab => ({
  app: t.app ?? '',
  type: t.type ?? '',
  key: t.key ?? '',
  title: t.title,
});

const park = (s: Strip, gone: RightTab[], parked: Map<string, Parked>): Strip => {
  for (const t of gone) {
    const p = parked.get(t.app ?? '') ?? { tabs: [], active: null };
    p.tabs.push(t);
    if (s.open && t.id === s.active) p.active = t.id;
    parked.set(t.app ?? '', p);
  }
  const tabs = s.tabs.filter((t) => !gone.includes(t));
  if (tabs.some((t) => t.id === s.active)) return { ...s, tabs };
  const i = Math.min(
    s.tabs.findIndex((t) => t.id === s.active),
    tabs.length - 1
  );
  return { tabs, active: tabs[Math.max(0, i)]?.id ?? '', open: s.open && tabs.length > 0 };
};

const restore = (s: Strip, live: (t: RightTab) => boolean, parked: Map<string, Parked>) => {
  let next = s;
  for (const [app, p] of parked) {
    const back = p.tabs.filter(live);
    if (!back.length) continue;
    p.tabs = p.tabs.filter((t) => !live(t));
    const active = p.active && back.some((t) => t.id === p.active) ? p.active : null;
    if (active) p.active = null;
    next = {
      tabs: [...next.tabs, ...back],
      active: active ?? next.active,
      open: !!active || next.open,
    };
    if (!p.tabs.length) parked.delete(app);
  }
  return next;
};

// A typed tab lives while its type is registered: it leaves the strip with its app and comes back.
export const reconcile = (
  s: Strip,
  types: ReadonlyMap<string, PanelTabSpec>,
  parked: Map<string, Parked>
): Strip | null => {
  const live = (t: RightTab) => types.has(typeKeyOf(asTyped(t)));
  const gone = s.tabs.filter((t) => t.kind === 'typed' && !live(t));
  const coming = [...parked.values()].some((p) => p.tabs.some(live));
  if (!gone.length && !coming) return null;
  return restore(park(s, gone, parked), live, parked);
};

// The title of a tab the URL opens: the type title, and the last part of the key.
const titleOf = (spec: PanelTabSpec, key: string) =>
  key ? `${spec.title}: ${key.split('/').pop()}` : spec.title;

// A pending `?tab=` (a reload, Back) opens once the open app registers its type.
const usePending = (tabs: RightTabs, types: ReadonlyMap<string, PanelTabSpec>, app?: string) => {
  const { pending, setPending, add } = tabs;
  useEffect(() => {
    if (!pending || pending === 'inbox' || !app) return;
    const [type = '', ...rest] = pending.split(':');
    const spec = types.get(typeKeyOf({ app, type }));
    if (!spec) return;
    const key = rest.join(':');
    setPending(null);
    add(typedTab({ app, type, key, title: titleOf(spec, key) }), false);
  }, [pending, types, app]); // eslint-disable-line react-hooks/exhaustive-deps
};

// Binds the port calls to the strip and keeps typed tabs in step with the registered types.
export const useTypedTabs = (tabs: RightTabs, store: PanelTabs, app?: string) => {
  const types = useSyncExternalStore(store.subscribe, store.types, store.types);
  const latest = useRef(tabs);
  const parked = useRef(new Map<string, Parked>());
  useEffect(() => {
    latest.current = tabs;
  });
  useEffect(
    () =>
      store.bind({
        open: (t) => latest.current.add(typedTab(t)),
        close: (app, type, key) =>
          latest.current.closeWhere(
            (t) =>
              t.kind === 'typed' && t.app === app && t.type === type && (key ?? t.key) === t.key
          ),
      }),
    [store]
  );
  useEffect(() => {
    const { tabs: list, active, open } = latest.current;
    const next = reconcile({ tabs: list, active, open }, types, parked.current);
    if (next) latest.current.apply(next);
  }, [types]);
  usePending(tabs, types, app);
  return types;
};
