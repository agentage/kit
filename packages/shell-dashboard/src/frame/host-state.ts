import type { HostKind } from '@agentage/app';
import { isLoopback } from '@agentage/shell-core';
import { useSyncExternalStore } from 'react';

export const HOST_LABEL: Record<HostKind, string> = {
  local: 'Local',
  cloud: 'Cloud',
  hybrid: 'Hybrid',
};

// Which session this is, from the session's `host.kind`; `hybrid` is served as local.
export const sessionKindOf = (kind: HostKind | null): string | null =>
  kind && HOST_LABEL[kind === 'cloud' ? 'cloud' : 'local'];

let current: HostKind = 'local';
let picker: ((kind: HostKind) => void) | undefined;
const subs = new Set<() => void>();

// The kind by the address of the page, for a host that gave no session.
export const kindHere = (): HostKind => (isLoopback(location.hostname) ? 'local' : 'cloud');

// The session's host kind, set by the frame; a pick of the current kind does nothing.
export const initHost = (kind: HostKind | null, pick?: (kind: HostKind) => void) => {
  current = kind ?? kindHere();
  picker = pick;
  subs.forEach((f) => f());
};

// The desktop app intercepts this navigation and switches the host; the demo picks in the page.
export const pickHost = (h: HostKind) => {
  if (h === current || h === 'hybrid') return;
  if (picker) return picker(h);
  location.assign(`${location.origin}/__desktop/host/${h}`);
};

const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));

// One host value for the host select and the Hosts settings section.
export const useHost = () => useSyncExternalStore(subscribe, () => current);
