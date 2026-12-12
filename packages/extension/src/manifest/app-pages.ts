import type { AppNavEntry } from '../host/app-bundle.js';

const trim = (path: string) => path.replace(/^\/+|\/+$/g, '');

// Every page path an app row declares in `agentage.app.nav` (flat items and group items), trimmed.
export const declaredPages = (nav: readonly AppNavEntry[] | undefined): Set<string> =>
  new Set((nav ?? []).flatMap((e) => ('items' in e ? e.items : [e]).map((i) => trim(i.path))));

// Whether a request path (relative to `/{id}/`) is a declared page: the router answers 404 for the rest.
export const isDeclaredPage = (nav: readonly AppNavEntry[] | undefined, path: string): boolean =>
  declaredPages(nav).has(trim(path));
