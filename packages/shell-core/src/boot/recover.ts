import { FAILED_CSS, FAILED_HTML } from './failed-page.js';

// Long enough for the rate limit of an address to have room for one page again.
export const RETRY_MS = 3000;
const KEY = 'ag.boot.retried';
const FILES = 'link[href^="/shell/"],script[src^="/shell/"]';

// True once until the page loads well, also across reloads; with no storage it is never true.
const mayRetry = (): boolean => {
  try {
    if (sessionStorage.getItem(KEY)) return false;
    sessionStorage.setItem(KEY, '1');
    return true;
  } catch {
    return false;
  }
};

const clear = () => {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // No storage: nothing was kept.
  }
};

const showPage = (reload: () => void) => {
  document.body.insertAdjacentHTML('beforeend', FAILED_HTML);
  document.querySelector('#shell-failed button')?.addEventListener('click', reload);
};

// Runs in <head> before the files it watches, and uses none of them. A script of the page also
// fails when a file that it imports fails.
export const recover = (reload = () => location.reload()): void => {
  let failed = false;
  const onError = ({ target }: Event) => {
    if (failed || !(target instanceof Element && target.matches(FILES))) return;
    failed = true;
    // The policy of the page refuses a style element, not a sheet made by a script.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(FAILED_CSS);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    if (mayRetry()) setTimeout(reload, RETRY_MS);
    else if (document.body) showPage(reload);
    else addEventListener('DOMContentLoaded', () => showPage(reload));
  };
  addEventListener('error', onError, true);
  addEventListener('load', () => failed || clear());
};
