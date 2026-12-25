// The wire of the preferences of the user, same-origin at the path that /shell/session names.
// A failed call is a null, never a throw. This path is for a host that names none.
export const PREFERENCES_URL = '/api/platform/preferences';
// The api clamps a page at 200 and a user holds at most 100 documents: one page is all.
const PAGE = '?limit=200';
export const PREFERENCES_TIMEOUT_MS = 4_000;
const JSON_ACCEPT = { Accept: 'application/json' };

export type PreferenceDocument = Record<string, unknown>;

export interface StoredPreference {
  data: PreferenceDocument;
  etag: string;
}

export type PutResult =
  | { kind: 'saved'; stored: StoredPreference }
  // 412: the document as the api holds it now; null when none is stored.
  | { kind: 'changed'; current: StoredPreference | null }
  | { kind: 'failed'; status: number };

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

// One item of the api: { extensionId, data, etag, updatedAt }; anything else is dropped.
const itemOf = (v: unknown): ({ extensionId: string } & StoredPreference) | null => {
  if (!isObject(v) || !isObject(v['data'])) return null;
  const { extensionId, data, etag } = v;
  if (typeof extensionId !== 'string' || typeof etag !== 'string') return null;
  return { extensionId, data, etag };
};

const storedOf = (v: unknown): StoredPreference | null => {
  const item = itemOf(v);
  return item && { data: item.data, etag: item.etag };
};

// A hung host must not hold the shell: the call is aborted after `ms`.
const call = async (fetchImpl: typeof fetch, url: string, init: RequestInit, ms: number) => {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), ms);
  try {
    const res = await fetchImpl(url, { ...init, signal: abort.signal });
    const body: unknown = await res.json().catch(() => null);
    return { status: res.status, body: isObject(body) ? body : {} };
  } catch {
    return { status: 0, body: {} };
  } finally {
    clearTimeout(timer);
  }
};

// Every document of the user by extension id; null when the list is not there (404, 401, 5xx,
// a time-out, or an answer that is not the list).
export const readAll = async (
  fetchImpl: typeof fetch,
  base: string,
  ms = PREFERENCES_TIMEOUT_MS
): Promise<Map<string, StoredPreference> | null> => {
  const { status, body } = await call(fetchImpl, `${base}${PAGE}`, { headers: JSON_ACCEPT }, ms);
  if (status !== 200 || body['success'] !== true || !Array.isArray(body['data'])) return null;
  const items = body['data'].map(itemOf).filter((x) => x !== null);
  return new Map(items.map(({ extensionId, ...stored }) => [extensionId, stored]));
};

// If-Match on a known document, else If-None-Match: * (create only), so no write is blind.
export const putOne = async (
  fetchImpl: typeof fetch,
  base: string,
  id: string,
  data: PreferenceDocument,
  etag: string | null,
  ms = PREFERENCES_TIMEOUT_MS
): Promise<PutResult> => {
  const headers = {
    ...JSON_ACCEPT,
    'Content-Type': 'application/json',
    ...(etag ? { 'If-Match': etag } : { 'If-None-Match': '*' }),
  };
  const init = { method: 'PUT', headers, body: JSON.stringify({ data }) };
  const url = `${base}/${encodeURIComponent(id)}`;
  const { status, body } = await call(fetchImpl, url, init, ms);
  const stored = storedOf(body['data']);
  if ((status === 200 || status === 201) && stored) return { kind: 'saved', stored };
  if (status !== 412) return { kind: 'failed', status };
  const details = isObject(body['error']) ? body['error']['details'] : undefined;
  if (!isObject(details) || !('current' in details)) return { kind: 'failed', status };
  return { kind: 'changed', current: storedOf(details['current']) };
};
