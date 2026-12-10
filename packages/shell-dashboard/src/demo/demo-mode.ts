const KEY = 'ag.demo';

const remember = (on: boolean) => {
  try {
    if (on) sessionStorage.setItem(KEY, '1');
    else sessionStorage.removeItem(KEY);
  } catch {
    // Blocked storage: demo lasts this page only.
  }
};

const remembered = () => {
  try {
    return sessionStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
};

// Demo is on with `<meta name="agentage-demo">` or `?demo=1` (kept for this tab); `?demo=0` ends it.
export const isDemo = (): boolean => {
  if (document.querySelector('meta[name="agentage-demo"]')) return true;
  const flag = new URLSearchParams(location.search).get('demo');
  if (flag === '1' || flag === '0') remember(flag === '1');
  return remembered();
};
