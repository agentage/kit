import type { ExtensionSwitches, PreferencesPort, ShellPort } from '@agentage/app';
import { useMemo } from 'react';
import { enabledMapOf, managesSwitches, SHELL_DOCUMENT } from './enabled-rule.js';
import type { PreferenceDocument } from './preferences-wire.js';
import type { PreferencesStore } from './preferences.js';
import type { AppRow } from './host.types.js';

const readyOf = (store: PreferencesStore) => () => store.current().status === 'ready';

// The port of one app: its own document only, so no app reads or writes another id.
export const preferencesPortOf = (store: PreferencesStore, id: string): PreferencesPort => ({
  document: () => store.document(id),
  ready: readyOf(store),
  save: (update) => store.save(id, update),
  subscribe: store.subscribe,
});

const withChoice = (doc: PreferenceDocument, id: string, on: boolean | null) => {
  const enabled: Record<string, boolean> = { ...enabledMapOf(doc) };
  if (on === null) delete enabled[id];
  else enabled[id] = on;
  return { ...doc, enabled };
};

// The switches in the shell document; other keys of that document are kept as stored.
export const extensionSwitchesOf = (store: PreferencesStore): ExtensionSwitches => ({
  get: (id) => enabledMapOf(store.document(SHELL_DOCUMENT))[id] ?? null,
  set: async (id, on) => void (await store.save(SHELL_DOCUMENT, (doc) => withChoice(doc, id, on))),
  ready: readyOf(store),
  subscribe: store.subscribe,
});

// The open app's shell port, with the switches only for the manager row (managesSwitches).
export const useAppPreferencePorts = (
  store: PreferencesStore | null,
  row: { id: string; app: Pick<AppRow, 'shell'> } | undefined,
  port: ShellPort | undefined
) => {
  const id = row?.id;
  const manages = !!row && managesSwitches(row);
  const prefs = useMemo(
    () => (store && id ? preferencesPortOf(store, id) : undefined),
    [store, id]
  );
  const shell = useMemo(
    () => (port && store && manages ? { ...port, extensions: extensionSwitchesOf(store) } : port),
    [port, store, manages]
  );
  return { prefs, shell };
};
