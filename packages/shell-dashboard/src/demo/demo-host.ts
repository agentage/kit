import type { HostKind } from '@agentage/app';

const KEY = 'ag.demo.host';

// The demo session's host kind: the host select stores it and loads the page again with it.
export const demoHostKind = (): HostKind => {
  try {
    return sessionStorage.getItem(KEY) === 'cloud' ? 'cloud' : 'local';
  } catch {
    return 'local';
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
