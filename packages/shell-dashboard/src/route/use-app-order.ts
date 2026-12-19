import {
  ORDER_KEY,
  orderOf,
  readStore,
  SHELL_DOCUMENT,
  withOrder,
  writeStore,
  type PreferencesSnapshot,
  type PreferencesStore,
} from '@agentage/shell-core';
import { useMemo, useState } from 'react';

// localStorage on a host with no preferences (daemon, desktop), and while they are not read.
export const LOCAL_ORDER_KEY = 'ag.apps.order';

const localDoc = (): Record<string, unknown> => {
  try {
    return { [ORDER_KEY]: JSON.parse(readStore(LOCAL_ORDER_KEY) ?? '{}') as unknown };
  } catch {
    return {};
  }
};

export const readLocalOrder = (host: string): string[] => orderOf(localDoc(), host);

export const writeLocalOrder = (host: string, ids: readonly string[]): void =>
  writeStore(LOCAL_ORDER_KEY, JSON.stringify(withOrder(localDoc(), host, ids)[ORDER_KEY]));

// One save at a time, and the latest order wins: a burst of key moves never races on the ETag.
export const createOrderWriter = (store: PreferencesStore, host: string, onError: () => void) => {
  let busy = false;
  let next: readonly string[] | null = null;
  const pump = (): void => {
    if (busy || !next) return;
    const ids = next;
    next = null;
    busy = true;
    store
      .save(SHELL_DOCUMENT, (doc) => withOrder(doc, host, ids))
      .catch(onError)
      .finally(() => ((busy = false), pump()));
  };
  return (ids: readonly string[]) => ((next = ids), pump());
};

// This host's order: the shell document once read, else localStorage; a stable onError keeps the queue.
export const useAppOrder = (
  store: PreferencesStore | null,
  snap: PreferencesSnapshot,
  host: string,
  onError: () => void
) => {
  const [mine, setMine] = useState<{ host: string; ids: string[] } | null>(null);
  const cloud = !!store && snap.status === 'ready';
  const write = useMemo(
    () => (store ? createOrderWriter(store, host, onError) : null),
    [store, host, onError]
  );
  const stored = cloud ? orderOf(snap.docs.get(SHELL_DOCUMENT)?.data, host) : readLocalOrder(host);
  const ids = mine?.host === host ? mine.ids : stored;
  const set = (next: string[]) => {
    setMine({ host, ids: next });
    writeLocalOrder(host, next);
    if (cloud) write?.(next);
  };
  return { ids, set };
};
