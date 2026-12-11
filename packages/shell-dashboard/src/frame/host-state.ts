import type { HostKind } from '@agentage/app';
import { useSyncExternalStore } from 'react';

export const HOST_LABEL: Record<HostKind, string> = {
  local: 'Local',
  cloud: 'Cloud',
  hybrid: 'Hybrid',
};

let current: HostKind = 'local';
let picker: ((kind: HostKind) => void) | undefined;
const subs = new Set<() => void>();

// The session's host kind, set by the frame; with none yet the select shows Local, the first host.
export const initHost = (kind: HostKind | null, pick?: (kind: HostKind) => void) => {
  current = kind ?? 'local';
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
