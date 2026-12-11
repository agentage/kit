import type { AsideKey } from '@agentage/app';
import { useEffect, useRef, useState } from 'react';
import type { RightTab } from './frame.types.js';

export const ASIDE_TITLE: Record<AsideKey, string> = {
  details: 'Details',
  inspect: 'Inspect',
  inbox: 'Inbox',
};

export type RightMode = 'split' | 'full';

const ASIDE_KINDS = new Set<string>(['details', 'inspect', 'inbox']);
export const keyOf = (t: RightTab | null | undefined): AsideKey | null =>
  t && ASIDE_KINDS.has(t.kind) ? (t.kind as AsideKey) : null;

// The strip as one value: what `apply` sets when typed tabs leave or come back.
export interface Strip {
  tabs: RightTab[];
  active: string;
  open: boolean;
}

export const asideTab = (key: AsideKey): RightTab => ({
  id: key,
  kind: key,
  title: ASIDE_TITLE[key],
});

interface Input {
  // The aside key of the URL (`?details=1`): apps open it through `openAside`.
  aside: AsideKey | null;
  setAside: (key: AsideKey | null) => void;
  initial?: RightTab[];
}

// The tabs of the right panel; an aside tab and the URL key follow each other both ways.
export const useRightTabs = ({ aside, setAside, initial = [] }: Input) => {
  const first = aside ? [asideTab(aside)] : initial;
  const [tabs, setTabs] = useState<RightTab[]>(first);
  const [active, setActive] = useState(first[0]?.id ?? '');
  const [open, setOpen] = useState(first.length > 0);
  const [mode, setMode] = useState<RightMode>('split');
  const [seen, setSeen] = useState(aside);
  // An app's openAside changes the URL key: its tab opens (state adjusted during render).
  if (aside !== seen) {
    setSeen(aside);
    if (aside) {
      setTabs((ts) => (ts.some((t) => t.id === aside) ? ts : [...ts, asideTab(aside)]));
      setActive(aside);
      setOpen(true);
    }
  }
  // The default tabs put the active tab's key into the URL once.
  useEffect(() => {
    const want = first.length && open ? keyOf(first[0]) : aside;
    if (want !== aside) setAside(want);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const path = useRef(location.pathname);
  // A page change drops the URL key: the open aside tab stays, so its key goes back.
  useEffect(() => {
    const key = open ? keyOf(tabs.find((t) => t.id === active)) : null;
    if (key && aside === null && location.pathname !== path.current) setAside(key);
    path.current = location.pathname;
  });

  const select = (id: string, list = tabs) => {
    const tab = list.find((t) => t.id === id);
    setActive(id);
    setAside(keyOf(tab));
  };

  const add = (tab: RightTab) => {
    const list = tabs.some((t) => t.id === tab.id) ? tabs : [...tabs, tab];
    setTabs(list);
    setOpen(true);
    select(tab.id, list);
  };

  const closePanel = () => {
    setOpen(false);
    setMode('split');
    setAside(null);
  };

  const closeWhere = (gone: (t: RightTab) => boolean) => {
    const i = Math.max(
      0,
      tabs.findIndex((t) => t.id === active)
    );
    const list = tabs.filter((t) => !gone(t));
    setTabs(list);
    if (!list.length) return closePanel();
    if (!list.some((t) => t.id === active)) select((list[i] ?? list.at(-1)!).id, list);
  };
  const close = (id: string) => closeWhere((t) => t.id === id);

  const apply = (s: Strip) => {
    setTabs(s.tabs);
    setActive(s.active);
    setOpen(s.open);
    setAside(s.open ? keyOf(s.tabs.find((t) => t.id === s.active)) : null);
  };

  const toggle = (fallback: RightTab) => {
    if (open) return closePanel();
    if (!tabs.length) return add(fallback);
    setOpen(true);
    select(active || tabs[0]!.id);
  };

  const current = tabs.find((t) => t.id === active) ?? null;
  return {
    tabs,
    active,
    current,
    open,
    mode,
    setMode,
    select,
    add,
    close,
    closeWhere,
    apply,
    closePanel,
    toggle,
  };
};

export type RightTabs = ReturnType<typeof useRightTabs>;
