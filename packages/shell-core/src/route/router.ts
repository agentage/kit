import type { AppRoute } from '@agentage/app';
import { useEffect, useState } from 'react';

// The one query key of the right panel: the active tab, `inbox`, `{type}` or `{type}:{key}`.
export const TAB_KEY = 'tab';

// The first path segments the host keeps for itself (the kit's ROOT_ROUTE_OWN): the server never
// serves the shell page under them, so they are never a page of the primary either.
export const KEPT_FIRST_SEGMENTS: ReadonlySet<string> = new Set([
  'api',
  'mcp',
  'app',
  'ui',
  'shell',
  'host',
  'health',
  'files',
  'connector',
  'git',
  '.well-known',
]);

export interface RouteHost {
  // The ids of the rows of the host, and the id of its primary extension when it names one (D5).
  ids: readonly string[];
  primary?: string;
}

export interface Route {
  // The first path segment; '' on `/`.
  id: string;
  // The rest of the path after `/{id}/`.
  page: string;
  // The active right panel tab of the URL (`?tab=`); null while the panel is closed.
  tab: string | null;
  // What the open app reads from useAppShell().route.
  app: AppRoute;
}

export const parseRoute = (pathname: string, search: string): Route => {
  const [id = '', ...rest] = pathname.replace(/^\/+/, '').split('/');
  const params = new URLSearchParams(search);
  const page = rest.join('/');
  return {
    id: decodeURIComponent(id),
    page,
    tab: params.get(TAB_KEY) || null,
    app: { path: page, query: Object.fromEntries(params) },
  };
};

// D5: the route a host with a primary serves for a raw path. A first segment of another row, or
// of a name the host keeps, answers as before; every other path is a page of the primary row,
// and the whole path without the leading slash is the page the app reads (`/` gives '').
export const viewOf = (raw: Route, host?: RouteHost): Route => {
  const named = host?.primary;
  const ids = host?.ids;
  if (named === undefined || ids === undefined) return raw;
  if (raw.id === '') return { ...raw, id: named, app: { ...raw.app, path: '' } };
  if (ids.includes(raw.id) || KEPT_FIRST_SEGMENTS.has(raw.id)) return raw;
  const page = [raw.id, ...(raw.page ? [raw.page] : [])].join('/');
  return { ...raw, id: named, page, app: { ...raw.app, path: page } };
};

// The href of a page of an app (D5). On the primary row it is bare — `/page`, `/` on the empty
// page — when the host serves it bare: its first segment names no row and no kept name, and its
// last segment has no dot (a dotted path at `/` is a file of the api part). Every other page of
// the primary keeps the row form `/{id}/{page}`, which the server serves as a page of the
// primary too; another row always keeps the row form.
export const pageHref = (id: string, page: string, host?: RouteHost): string => {
  const rel = page.replace(/^\/+|\/+$/g, '');
  const named = host?.primary;
  const ids = host?.ids;
  if (named === undefined || ids === undefined || id !== named) {
    // The row form of today, trailing slash on the empty page.
    return rel ? `/${id}/${rel}` : `/${id}/`;
  }
  if (rel === '') return '/';
  const first = rel.split('/')[0] ?? '';
  const last = rel.split('/').at(-1) ?? '';
  const bare = !ids.includes(first) && !KEPT_FIRST_SEGMENTS.has(first) && !last.includes('.');
  return bare ? `/${rel}` : `/${id}/${rel}`;
};

const current = () => parseRoute(location.pathname, location.search);
const listeners = new Set<() => void>();

// The history API: push a path (`/{id}/{page}`, or `/{page}` on the primary row).
export const navigate = (href: string): void => {
  if (href === location.pathname + location.search) return;
  history.pushState(null, '', href);
  listeners.forEach((fn) => fn());
};

// Swaps the current history entry, so Back does not return to the redirecting path.
export const replacePath = (href: string): void => {
  history.replaceState(null, '', href);
  listeners.forEach((fn) => fn());
};

// Sets the tab key and keeps the path: a tab the user or an app opens pushes a history entry, a
// shell sync replaces it. An unchanged URL does nothing, so the route keeps its identity.
export const setTab = (tab: string | null, push = false): void => {
  const params = new URLSearchParams(location.search);
  if ((params.get(TAB_KEY) || null) === tab) return;
  if (tab) params.set(TAB_KEY, tab);
  else params.delete(TAB_KEY);
  // `:` is legal in a query; kept as is, `?tab=history:a.md` stays readable.
  const query = params.toString().replace(/%3A/gi, ':');
  const href = location.pathname + (query ? `?${query}` : '');
  if (push) history.pushState(null, '', href);
  else history.replaceState(null, '', href);
  listeners.forEach((fn) => fn());
};

export const useRoute = (): Route => {
  const [route, setRoute] = useState(current);
  useEffect(() => {
    const sync = () => setRoute(current);
    listeners.add(sync);
    window.addEventListener('popstate', sync);
    return () => {
      listeners.delete(sync);
      window.removeEventListener('popstate', sync);
    };
  }, []);
  return route;
};
