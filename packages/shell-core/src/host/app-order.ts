import type { PreferenceDocument } from './preferences-wire.js';

// The key in the shell document: { "order": { "<host>": ["<extension id>", ...] } }.
export const ORDER_KEY = 'order';

const idsOf = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

// The stored orders per host; a value that is not a list of ids is no order.
export const orderMapOf = (doc: unknown): Record<string, string[]> => {
  const map = (doc as PreferenceDocument | undefined)?.[ORDER_KEY];
  if (typeof map !== 'object' || map === null || Array.isArray(map)) return {};
  return Object.fromEntries(Object.entries(map).map(([host, ids]) => [host, idsOf(ids)]));
};

export const orderOf = (doc: unknown, host: string): string[] => orderMapOf(doc)[host] ?? [];

// The document with this host's order set (an empty list removes it); other keys are kept.
export const withOrder = (
  doc: PreferenceDocument,
  host: string,
  ids: readonly string[]
): PreferenceDocument => {
  const order: Record<string, string[]> = { ...orderMapOf(doc) };
  if (ids.length) order[host] = [...ids];
  else delete order[host];
  return { ...doc, [ORDER_KEY]: order };
};

interface Orderable {
  id: string;
  app: { pinned?: boolean };
}

// The stored ids first, then the rest in the given order; pinned rows keep their places.
export const applyOrder = <R extends Orderable>(rows: R[], ids: readonly string[]): R[] => {
  if (!ids.length) return rows;
  const free = rows.filter((r) => !r.app.pinned);
  const rank = (r: R) => (ids.includes(r.id) ? ids.indexOf(r.id) : ids.length);
  const sorted = free
    .map((r, i) => ({ r, i }))
    .sort((a, b) => rank(a.r) - rank(b.r) || a.i - b.i)
    .map((x) => x.r);
  let at = 0;
  return rows.map((r) => (r.app.pinned ? r : sorted[at++]!));
};

// The ids with `id` taken out and put at `toIndex` (an index of the list without it).
export const movedIds = (ids: readonly string[], id: string, toIndex: number): string[] => {
  const rest = ids.filter((x) => x !== id);
  return [...rest.slice(0, toIndex), id, ...rest.slice(toIndex)];
};
