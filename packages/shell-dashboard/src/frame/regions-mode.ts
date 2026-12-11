const KEY = 'ag.regions';

const remember = (on: boolean) => {
  try {
    if (on) sessionStorage.setItem(KEY, '1');
    else sessionStorage.removeItem(KEY);
  } catch {
    // Blocked storage: the mode lasts this page only.
  }
};

const remembered = () => {
  try {
    return sessionStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
};

// Review mode: `<meta name="agentage-regions">` or `?regions=1` (kept for this tab); `?regions=0` ends it.
export const applyRegionsMode = (): boolean => {
  const flag = new URLSearchParams(location.search).get('regions');
  if (flag === '1' || flag === '0') remember(flag === '1');
  const meta = !!document.querySelector('meta[name="agentage-regions"]');
  const on = flag === '0' ? false : meta || remembered();
  document.documentElement.classList.toggle('regions', on);
  return on;
};
