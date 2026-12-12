import type { AppNavEntry } from './manifest.schema.js';

const trim = (path: string) => path.replace(/^\/+|\/+$/g, '');

// Every page path an app row declares in `agentage.app.nav` (flat items and group items), trimmed.
export const declaredPages = (nav: readonly AppNavEntry[] | undefined): Set<string> =>
  new Set((nav ?? []).flatMap((e) => ('items' in e ? e.items : [e]).map((i) => trim(i.path))));

// Whether a path (relative to `/{id}/`) is in the nav. An app with no nav declares no pages (it may list them with setPages), so the caller must not 404 on `false` for it.
export const isDeclaredPage = (nav: readonly AppNavEntry[] | undefined, path: string): boolean =>
  declaredPages(nav).has(trim(path));
