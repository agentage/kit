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

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

// Demo is on with `<meta name="agentage-demo">` (the server writes it), or on a loopback origin with
// `?demo=1` (kept for this tab; `?demo=0` ends it). Any other origin ignores the URL and the kept flag.
export const isDemo = (href: string = location.href, doc: Document = document): boolean => {
  if (doc.querySelector('meta[name="agentage-demo"]')) return true;
  const url = new URL(href);
  if (!LOOPBACK.has(url.hostname)) return false;
  const flag = url.searchParams.get('demo');
  if (flag === '1' || flag === '0') remember(flag === '1');
  return remembered();
};
