export type Scenario = 'full' | 'preinstalled' | 'empty' | 'signed-out';

// Picked by URL only: `?scenario=full|preinstalled|empty|signed-out`.
export const SCENARIOS: Scenario[] = ['full', 'preinstalled', 'empty', 'signed-out'];

const KEY = 'ag.scenario';
const asScenario = (v: string | null): Scenario | null => SCENARIOS.find((s) => s === v) ?? null;

export const setScenario = (s: Scenario) => {
  try {
    sessionStorage.setItem(KEY, s);
  } catch {
    // Blocked storage: the scenario lasts this page only.
  }
};

const stored = () => {
  try {
    return asScenario(sessionStorage.getItem(KEY));
  } catch {
    return null;
  }
};

// The demo sign-in link stands in for the auth page: its `next` on this origin is where it returns.
const returnOf = (url: URL): string | null => {
  const next = url.searchParams.get('next');
  return next && URL.canParse(next) && new URL(next).origin === url.origin ? next : null;
};

// `?scenario=` is read once, kept for this tab and dropped from the URL; later reads use the kept value.
export const applyScenario = (): Scenario => {
  const url = new URL(location.href);
  const flag = asScenario(url.searchParams.get('scenario'));
  if (url.searchParams.has('scenario')) {
    if (flag) setScenario(flag);
    url.searchParams.delete('scenario');
    history.replaceState(history.state, '', returnOf(url) ?? url);
  }
  return currentScenario();
};

export const currentScenario = (): Scenario => stored() ?? 'full';
