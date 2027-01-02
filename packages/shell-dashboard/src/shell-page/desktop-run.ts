const atLeast = (agent: string, floor: readonly number[]): boolean => {
  const found = /agentage-desktop\/(\d+)\.(\d+)\.(\d+)/.exec(agent);
  if (!found) return false;
  const version = found.slice(1).map(Number);
  const at = floor.findIndex((n, i) => n !== version[i]);
  return at === -1 || version[at]! > floor[at]!;
};

// From 0.2.3 the desktop answers `?do=again` and `?do=cancel`; an older one reads both as "sign in".
export const knowsRun = (agent: string): boolean => atLeast(agent, [0, 2, 3]);

// From 0.3.0 the desktop catches this path on a cloud host too; an older one would load it, a 404 there.
export const RUN_PATH = '/shell/sign-in';
export const knowsCloudRun = (agent: string): boolean => atLeast(agent, [0, 3, 0]);

// From 0.3.4 the desktop reads `chrome=overlay` and draws the window controls; an older one keeps the native frame.
export const knowsPopupChrome = (agent: string): boolean => atLeast(agent, [0, 3, 4]);

// How a cloud run ended; the desktop loads the page again with it in the hash.
export type RunResult = 'ended' | 'failed' | 'cancelled';

export const runResultOf = (hash: string): RunResult | null =>
  (/^#sign-in=(ended|failed|cancelled)$/.exec(hash)?.[1] as RunResult | undefined) ?? null;
