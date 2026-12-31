import type { HostKind } from '@agentage/app';

const KEY = 'ag.demo.host';

// The demo session's host kind: the host select stores it and loads the page again with it.
export const demoHostKind = (first: HostKind = 'local'): HostKind => {
  try {
    const kept = sessionStorage.getItem(KEY);
    return kept === 'cloud' || kept === 'local' ? kept : first;
  } catch {
    return first;
  }
};

export const pickDemoHost = (kind: HostKind): void => {
  try {
    sessionStorage.setItem(KEY, kind);
  } catch {
    // Blocked storage: the demo stays on its host.
  }
  location.reload();
};
