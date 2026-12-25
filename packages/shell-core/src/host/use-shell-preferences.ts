import { useEffect, useMemo, useSyncExternalStore } from 'react';
import {
  createPreferences,
  type PreferencesSnapshot,
  type PreferencesStore,
} from './preferences.js';
import type { SessionAccess } from './session-access.js';
import type { ShellDeps } from './host.types.js';

// Only a cloud host serves the preferences api. The daemon has no such route today, so it is not
// asked.
const READS_PREFERENCES = new Set(['cloud']);

// One store per signed-in user and host kind: one read when the shell starts, none again on a
// session read of the same user. Signed out or another kind: unavailable at once, no request.
export const useShellPreferences = (
  deps: ShellDeps,
  access: Pick<SessionAccess, 'state' | 'kind' | 'user' | 'preferences'>
): PreferencesStore | null => {
  const userId = access.user?.id ?? null;
  const reads = access.state === 'in' && !!access.kind && READS_PREFERENCES.has(access.kind);
  const base = access.preferences;
  const pending = access.state === 'pending';
  const store = useMemo(
    () =>
      pending
        ? null
        : createPreferences(deps.fetch, reads && userId ? 'pending' : 'unavailable', base),
    [deps, pending, reads, userId, base]
  );
  useEffect(() => void store?.load(), [store]);
  return store;
};

// The snapshot of the store, or pending while the session is read.
export const usePreferencesSnapshot = (store: PreferencesStore | null) =>
  useSyncExternalStore(store?.subscribe ?? NONE, () => store?.current() ?? PENDING);

const NONE = () => () => undefined;
const PENDING: PreferencesSnapshot = { status: 'pending', docs: new Map() };
