import { useEffect, useRef, useState } from 'react';
import type { RightTab } from './frame.types.js';

export const INBOX: RightTab = { id: 'inbox', kind: 'inbox', title: 'Inbox' };

export type RightMode = 'split' | 'full';

// The URL value of a tab (`?tab=`): `inbox`, `{type}` or `{type}:{key}`.
export const urlOf = (t: RightTab): string =>
  t.kind === 'inbox' ? 'inbox' : t.key ? `${t.type}:${t.key}` : (t.type ?? '');

// The strip as one value: what `apply` sets when typed tabs leave or come back.
export interface Strip {
  tabs: RightTab[];
  active: string;
  open: boolean;
}

interface Input {
  // The `?tab=` of the URL and its writer: push for a user or app change, replace for a sync.
  tab: string | null;
  setTab: (tab: string | null, push?: boolean) => void;
  // Opened on a first load with no `?tab=`.
  seed?: string;
}

// Back and Forward move the strip to the URL; a page change that drops the key puts it back.
const useFollowUrl = (want: string | null, input: Input, fromUrl: (tab: string | null) => void) => {
  const path = useRef(location.pathname);
  useEffect(() => {
    const moved = location.pathname !== path.current;
    path.current = location.pathname;
    if (want === input.tab) return;
    if (input.tab === null && moved) input.setTab(want);
    else fromUrl(input.tab);
  });
};

// The tabs of the right panel; the active tab and the `?tab=` key follow each other both ways.
export const useRightTabs = (input: Input) => {
  const { setTab } = input;
  const [tabs, setTabs] = useState<RightTab[]>([]);
  const [active, setActive] = useState('');
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<RightMode>('split');
  // A URL tab that no strip tab matches yet: it opens when its type registers.
  const [pending, setPending] = useState(() => input.tab ?? input.seed ?? null);
  const current = tabs.find((t) => t.id === active) ?? null;
  const want = open && current ? urlOf(current) : null;

  const show = (tab: RightTab, push = true) => {
    setTabs((ts) => (ts.some((t) => t.id === tab.id) ? ts : [...ts, tab]));
    setActive(tab.id);
    setOpen(true);
    setTab(urlOf(tab), push);
  };
  const closePanel = (push = true) => {
    setOpen(false);
    setMode('split');
    setTab(null, push);
  };
  const fromUrl = (tab: string | null) => {
    if (tab === null) return open && (setOpen(false), setMode('split'));
    const hit = tabs.find((t) => urlOf(t) === tab) ?? (tab === 'inbox' ? INBOX : null);
    if (hit) show(hit, false);
    else setPending(tab);
  };
  useFollowUrl(want, input, fromUrl);

  const select = (id: string) => {
    const tab = tabs.find((t) => t.id === id);
    if (tab) show(tab);
  };
  const closeWhere = (gone: (t: RightTab) => boolean) => {
    const i = Math.max(
      0,
      tabs.findIndex((t) => t.id === active)
    );
    const list = tabs.filter((t) => !gone(t));
    setTabs(list);
    if (!list.length) return closePanel();
    if (!list.some((t) => t.id === active)) show(list[i] ?? list.at(-1)!);
  };
  const apply = (s: Strip) => {
    setTabs(s.tabs);
    setActive(s.active);
    setOpen(s.open);
    const tab = s.tabs.find((t) => t.id === s.active);
    setTab(s.open && tab ? urlOf(tab) : null);
  };
  const toggle = (fallback: () => void) => {
    if (open) return closePanel();
    const tab = current ?? tabs[0];
    if (tab) show(tab);
    else fallback();
  };
  return {
    ...{ tabs, active, current, open, mode, setMode, pending, setPending },
    ...{ select, add: show, close: (id: string) => closeWhere((t) => t.id === id), closeWhere },
    ...{ apply, closePanel, toggle },
  };
};

export type RightTabs = ReturnType<typeof useRightTabs>;
