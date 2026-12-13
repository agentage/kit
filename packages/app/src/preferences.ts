import { useCallback, useMemo, useSyncExternalStore } from 'react';
import type { PreferenceDocument, PreferencesPort } from './app.types.js';
import { useAppContext } from './context.js';

const EMPTY: PreferenceDocument = Object.freeze({});

// A shell with no preferences: nothing stored, nothing written.
const NO_PREFERENCES: PreferencesPort = {
  document: () => EMPTY,
  ready: () => false,
  save: () => Promise.reject(new Error('this shell has no preferences')),
  subscribe: () => () => undefined,
};

export type PreferenceChange<T> = Partial<T> | ((current: Partial<T>) => Partial<T>);

export interface AppPreferences<T> {
  // The app's own document; {} when none is stored.
  data: Partial<T>;
  // false while the shell has not read the preferences: save then rejects.
  ready: boolean;
  // An object sets those top-level keys; a function returns the whole new document.
  save: (change: PreferenceChange<T>) => Promise<Partial<T>>;
}

// The preferences document of the app's own extension id; an app never names another id.
export const useAppPreferences = <
  T extends PreferenceDocument = PreferenceDocument,
>(): AppPreferences<T> => {
  const port = useAppContext().prefs ?? NO_PREFERENCES;
  const data = useSyncExternalStore(port.subscribe, port.document, port.document) as Partial<T>;
  const ready = useSyncExternalStore(port.subscribe, port.ready, port.ready);
  const save = useCallback(
    async (change: PreferenceChange<T>) =>
      (await port.save((current) =>
        typeof change === 'function' ? change(current as Partial<T>) : { ...current, ...change }
      )) as Partial<T>,
    [port]
  );
  return useMemo(() => ({ data, ready, save }), [data, ready, save]);
};
