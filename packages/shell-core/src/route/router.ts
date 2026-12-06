import type { AppRoute, AsideKey } from '@agentage/app';
import { useEffect, useState } from 'react';

const ASIDE_KEYS: AsideKey[] = ['inspect', 'details', 'inbox'];

// The first path segments the host keeps for itself (the kit's ROOT_ROUTE_OWN): the server never
// serves the shell page under them, so they are never a page of the primary either.
const KEPT = new Set([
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
  aside: AsideKey | null;
  // What the open app reads from useAppShell().route.
  app: AppRoute;
}

export const parseRoute = (pathname: string, search: string): Route => {
  const [id = '', ...rest] = pathname.replace(/^\/+/, '').split('/');
  const params = new URLSearchParams(search);
  const aside = ASIDE_KEYS.find((k) => params.get(k) === '1') ?? null;
  const page = rest.join('/');
  return {
    id: decodeURIComponent(id),
    page,
    aside,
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
  if (ids.includes(raw.id) || KEPT.has(raw.id)) return raw;
  const page = [raw.id, ...(raw.page ? [raw.page] : [])].join('/');
  return { ...raw, id: named, page, app: { ...raw.app, path: page } };
};

const current = () => parseRoute(location.pathname, location.search);
const listeners = new Set<() => void>();

// The history API: push a path (`/{id}/{page}`, or `/{page}` on the primary row), keep the aside
// key only when asked.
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

// Opens or closes the aside: one reserved key in the query, the path stays.
export const setAside = (key: AsideKey | null): void => {
  const params = new URLSearchParams(location.search);
  ASIDE_KEYS.forEach((k) => params.delete(k));
  if (key) params.set(key, '1');
  const query = params.toString();
  history.replaceState(null, '', location.pathname + (query ? `?${query}` : ''));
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
