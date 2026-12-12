import type { AppNavEntry } from './manifest.schema.js';

const trim = (path: string) => path.replace(/^\/+|\/+$/g, '');

// Every page path an app row declares in `agentage.app.nav` (flat items and group items), trimmed.
export const declaredPages = (nav: readonly AppNavEntry[] | undefined): Set<string> =>
  new Set((nav ?? []).flatMap((e) => ('items' in e ? e.items : [e]).map((i) => trim(i.path))));

// Whether a path (relative to `/{id}/`) is in the nav. An app with no nav declares no pages (it may list them with setPages), so the caller must not 404 on `false` for it.
export const isDeclaredPage = (nav: readonly AppNavEntry[] | undefined, path: string): boolean =>
  declaredPages(nav).has(trim(path));

export interface PageList {
  nav?: readonly AppNavEntry[];
  pages?: readonly string[];
}

// Whether a path (relative to `/{id}/`) is a page of the app. With no `pages` key every path is (free routes). With the key: the root, each nav path and each `pages` entry; `/a/*` allows each path below `a/`. Slashes at the ends and the query do not count; a `.` or `..` segment is never a page.
export const isKnownPage = (app: PageList, path: string): boolean => {
  if (app.pages === undefined) return true;
  const here = trim(path.split(/[?#]/, 1)[0] ?? '');
  if (here.split('/').some((seg) => seg === '.' || seg === '..')) return false;
  if (here === '' || declaredPages(app.nav).has(here)) return true;
  return app.pages.some((entry) => {
    const page = trim(entry.endsWith('/*') ? entry.slice(0, -2) : entry);
    return entry.endsWith('/*') ? here.startsWith(`${page}${page && '/'}`) : here === page;
  });
};
