export type Scenario = 'full' | 'preinstalled' | 'empty' | 'signed-out';

export const SCENARIOS: { id: Scenario; label: string }[] = [
  { id: 'full', label: 'Full' },
  { id: 'preinstalled', label: 'Preinstalled only' },
  { id: 'empty', label: 'Empty (no extensions)' },
  { id: 'signed-out', label: 'Signed out' },
];

const KEY = 'ag.scenario';
const asScenario = (v: string | null): Scenario | null =>
  SCENARIOS.find((s) => s.id === v)?.id ?? null;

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

// `?scenario=` is read once, kept for this tab and dropped from the URL; later reads use the kept value.
export const applyScenario = (): Scenario => {
  const url = new URL(location.href);
  const flag = asScenario(url.searchParams.get('scenario'));
  if (url.searchParams.has('scenario')) {
    if (flag) setScenario(flag);
    url.searchParams.delete('scenario');
    history.replaceState(history.state, '', url);
  }
  return currentScenario();
};

export const currentScenario = (): Scenario => stored() ?? 'full';
