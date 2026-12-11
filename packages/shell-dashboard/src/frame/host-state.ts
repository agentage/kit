import { useSyncExternalStore } from 'react';

export type Host = 'local' | 'cloud';
export const HOST_LABEL: Record<Host, string> = { local: 'Local', cloud: 'Cloud' };

let current: Host = 'local';
let demo = false;
const subs = new Set<() => void>();

// The session's host kind and demo flag, set once by the frame; unknown kinds show as Local.
export const initHost = (kind: string | undefined, isDemo: boolean | undefined) => {
  current = kind === 'cloud' ? 'cloud' : 'local';
  demo = !!isDemo;
  subs.forEach((f) => f());
};

// The desktop app intercepts this navigation and switches the host; demo mode keeps it in the page.
export const pickHost = (h: Host) => {
  if (h === current) return;
  if (!demo) return location.assign(`${location.origin}/__desktop/host/${h}`);
  current = h;
  subs.forEach((f) => f());
};

const subscribe = (f: () => void) => (subs.add(f), () => void subs.delete(f));

// One host value for the host select and the Hosts settings section.
export const useHost = () => useSyncExternalStore(subscribe, () => current);
