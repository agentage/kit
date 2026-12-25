import {
  PREFERENCES_URL,
  putOne,
  readAll,
  type PreferenceDocument,
  type StoredPreference,
} from './preferences-wire.js';

// pending: the first read runs; ready: the documents are here; unavailable: no read (a failed
// one, or a host with no preferences route): every reader gets {}, and nothing is written.
export type PreferencesStatus = 'pending' | 'ready' | 'unavailable';

export interface PreferencesSnapshot {
  status: PreferencesStatus;
  docs: ReadonlyMap<string, StoredPreference>;
}

// The caller's change: the document as stored now in, the whole new document out.
export type PreferenceUpdate = (current: PreferenceDocument) => PreferenceDocument;

export interface PreferencesStore {
  // One immutable value per change, for useSyncExternalStore.
  current: () => PreferencesSnapshot;
  document: (id: string) => PreferenceDocument;
  // The one read of the page; a second call joins the first.
  load: () => Promise<void>;
  // One PUT; on 412 the update runs again on the stored document, one more PUT, else it throws.
  save: (id: string, update: PreferenceUpdate) => Promise<PreferenceDocument>;
  subscribe: (listener: () => void) => () => void;
}

export class PreferencesError extends Error {
  constructor(
    message: string,
    readonly status: number
  ) {
    super(message);
    this.name = 'PreferencesError';
  }
}

const EMPTY: PreferenceDocument = Object.freeze({});

export const createPreferences = (
  fetchImpl: typeof fetch,
  // unavailable: a host with no preferences route; nothing is read and nothing is written.
  first: 'pending' | 'unavailable' = 'pending',
  base = PREFERENCES_URL
): PreferencesStore => {
  let snap: PreferencesSnapshot = { status: first, docs: new Map() };
  let loading: Promise<void> | null = null;
  const listeners = new Set<() => void>();
  const set = (next: PreferencesSnapshot) => {
    snap = next;
    listeners.forEach((fn) => fn());
  };
  const keep = (id: string, stored: StoredPreference | null) => {
    const docs = new Map(snap.docs);
    if (stored) docs.set(id, stored);
    else docs.delete(id);
    set({ ...snap, docs });
  };
  const write = async (id: string, update: PreferenceUpdate, stored: StoredPreference | null) => {
    const data = update(stored?.data ?? EMPTY);
    const result = await putOne(fetchImpl, base, id, data, stored?.etag ?? null);
    if (result.kind === 'saved') keep(id, result.stored);
    if (result.kind === 'changed') keep(id, result.current);
    return result;
  };
  return {
    current: () => snap,
    document: (id) => snap.docs.get(id)?.data ?? EMPTY,
    load: () => {
      if (snap.status !== 'pending') return Promise.resolve();
      loading ??= readAll(fetchImpl, base).then((docs) =>
        set(docs ? { status: 'ready', docs } : { status: 'unavailable', docs: new Map() })
      );
      return loading;
    },
    save: async (id, update) => {
      // A write from an empty copy would replace what the user stored: none before the read.
      if (snap.status !== 'ready') throw new PreferencesError('preferences are not loaded', 503);
      let result = await write(id, update, snap.docs.get(id) ?? null);
      if (result.kind === 'changed') result = await write(id, update, result.current);
      if (result.kind === 'saved') return result.stored.data;
      const status = result.kind === 'failed' ? result.status : 412;
      throw new PreferencesError(`preferences of ${id} were not saved (${status})`, status);
    },
    subscribe: (fn) => {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
  };
};
