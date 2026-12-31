// The first desktop version that answers `?do=again` and `?do=cancel` on its sign-in path.
const KNOWS_RUN = [0, 2, 3];

// An older desktop reads both links as "sign in", so it must not get them.
export const knowsRun = (agent: string): boolean => {
  const found = /agentage-desktop\/(\d+)\.(\d+)\.(\d+)/.exec(agent);
  if (!found) return false;
  const version = found.slice(1).map(Number);
  const at = KNOWS_RUN.findIndex((n, i) => n !== version[i]);
  return at === -1 || version[at]! > KNOWS_RUN[at]!;
};
