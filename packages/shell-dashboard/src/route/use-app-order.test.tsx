// @vitest-environment jsdom
import type {
  PreferenceDocument,
  PreferencesSnapshot,
  PreferencesStore,
} from '@agentage/shell-core';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createOrderWriter,
  readLocalOrder,
  useAppOrder,
  writeLocalOrder,
} from './use-app-order.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => localStorage.clear());

const fakeStore = (doc: PreferenceDocument) => {
  const saved: PreferenceDocument[] = [];
  const save = vi.fn((_id: string, update: (d: PreferenceDocument) => PreferenceDocument) => {
    saved.push(update(doc));
    return Promise.resolve(saved.at(-1)!);
  });
  return { store: { save } as unknown as PreferencesStore, save, saved };
};

const mountHook = async (store: PreferencesStore | null, snap: PreferencesSnapshot) => {
  const out: { current?: ReturnType<typeof useAppOrder> } = {};
  const Probe = () => ((out.current = useAppOrder(store, snap, 'here', () => undefined)), null);
  await act(async () => createRoot(document.createElement('div')).render(<Probe />));
  return out;
};

describe('the stored app order', () => {
  it('keeps one list per host in localStorage', () => {
    writeLocalOrder('here', ['b', 'a']);
    writeLocalOrder('there', ['c']);
    expect(readLocalOrder('here')).toEqual(['b', 'a']);
    writeLocalOrder('here', []);
    expect(readLocalOrder('here')).toEqual([]);
    expect(readLocalOrder('there')).toEqual(['c']);
    localStorage.setItem('ag.apps.order', 'not json');
    expect(readLocalOrder('there')).toEqual([]);
  });

  it('saves one order at a time, the latest wins, other keys are kept', async () => {
    const { store, save, saved } = fakeStore({ enabled: { x: false } });
    const write = createOrderWriter(store, 'here', () => undefined);
    write(['a']);
    write(['b']);
    write(['c']);
    await act(async () => new Promise((done) => setTimeout(done, 0)));
    expect(save).toHaveBeenCalledTimes(2);
    expect(saved.at(-1)).toEqual({ enabled: { x: false }, order: { here: ['c'] } });
  });

  it('falls back to localStorage while the preferences are not available', async () => {
    writeLocalOrder('here', ['b']);
    const out = await mountHook(null, { status: 'unavailable', docs: new Map() });
    expect(out.current?.ids).toEqual(['b']);
    await act(async () => out.current?.set(['c', 'b']));
    expect(out.current?.ids).toEqual(['c', 'b']);
    expect(readLocalOrder('here')).toEqual(['c', 'b']);
  });

  it('reads and writes the shell document once it is read', async () => {
    const data = { order: { here: ['a', 'b'] } };
    const { store, saved } = fakeStore(data);
    const docs = new Map([['shell', { data, etag: '"1"' }]]);
    const out = await mountHook(store, { status: 'ready', docs });
    expect(out.current?.ids).toEqual(['a', 'b']);
    await act(async () => out.current?.set(['b', 'a']));
    expect(saved).toEqual([{ order: { here: ['b', 'a'] } }]);
  });
});
