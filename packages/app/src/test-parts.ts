import { useMemo, useState } from 'react';
import type {
  ActionItem,
  AppContextValue,
  HostAdapter,
  Notice,
  PageLink,
  PreferenceDocument,
  PreferencesPort,
  RegionHost,
  RegionInfo,
  RegionName,
} from './app.types.js';
import type { Layout, Platform, ViewSource } from './host.js';
import type { SlotRecord, TestSlots } from './test-slots.js';

export interface TestCall {
  id: string;
  path: string;
  method: string;
  headers: Record<string, string>;
  body?: unknown;
}

// What a test reads back after the app ran: notices, api calls, the pages it went to and what it set.
export interface TestRecord extends SlotRecord {
  notices: Notice[];
  calls: TestCall[];
  pages: string[];
  pageLinks: PageLink[] | null;
  actions: ActionItem[] | null;
  // The bar of a mounted `<Region name="bottom">`; null while none is mounted.
  bottom: RegionInfo | null;
  // Each `signIn()` and `signOut()` call of the app, in order.
  auth: ('signIn' | 'signOut')[];
}

export const createTestRecord = (): TestRecord => ({
  notices: [],
  calls: [],
  pages: [],
  pageLinks: null,
  actions: null,
  bottom: null,
  popup: null,
  tabs: [],
  auth: [],
});

export const testRequest =
  (record: TestRecord, reply: (call: TestCall) => unknown): HostAdapter['request'] =>
  async (id, path, init) => {
    const headers = Object.fromEntries(new Headers(init.headers).entries());
    const body = typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    const call = { id, path, method: init.method ?? 'GET', headers, body };
    record.calls.push(call);
    const data = reply(call);
    if (data instanceof Response) return data;
    return new Response(JSON.stringify({ success: true, data }), {
      headers: { 'Content-Type': 'application/json' },
    });
  };

export const testAuth = (record: TestRecord): Pick<HostAdapter, 'signIn' | 'signOut'> => ({
  signIn: () => void record.auth.push('signIn'),
  signOut: async () => void record.auth.push('signOut'),
});

export const testShell = (record: TestRecord, slots: TestSlots): AppContextValue['shell'] => ({
  ...slots.port,
  notify: (n) => void record.notices.push(n),
  navigate: (page) => void record.pages.push(page),
  setPages: (pages) => void (record.pageLinks = pages),
  setActions: (items) => void (record.actions = items),
});

// A new prop value is a new source, so the app renders again with the new layout.
export const useTestView = (platform: Platform, layout: Layout): ViewSource =>
  useMemo(
    () => ({ platform, layout: () => layout, subscribe: () => () => undefined }),
    [platform, layout]
  );

// The bottom bar is the info of the last mounted bottom Region; it goes when that one unmounts.
const register =
  (record: TestRecord): RegionHost['register'] =>
  (name, info) => {
    if (name !== 'bottom') return () => undefined;
    const own = { ...info };
    record.bottom = own;
    return () => void (record.bottom === own && (record.bottom = null));
  };

export const useRegionHost = (
  slots: TestSlots,
  record: TestRecord
): [RegionHost, (name: RegionName) => (el: HTMLElement | null) => void] => {
  const [nodes] = useState(() => new Map<RegionName, HTMLElement>());
  const [listeners] = useState(() => new Set<() => void>());
  const host = useMemo<RegionHost>(
    () => ({
      node: (name) => nodes.get(name) ?? null,
      register: register(record),
      subscribe: (fn) => (listeners.add(fn), () => void listeners.delete(fn)),
      popups: slots.popups,
      tabs: slots.tabs,
    }),
    [nodes, listeners, slots, record]
  );
  const ref = (name: RegionName) => (el: HTMLElement | null) => {
    if (el) nodes.set(name, el);
    else nodes.delete(name);
    listeners.forEach((fn) => fn());
  };
  return [host, ref];
};

// The app's preferences in memory: ready, and each save replaces the document at once.
export const createTestPreferences = (initial: PreferenceDocument = {}): PreferencesPort => {
  let doc = initial;
  const listeners = new Set<() => void>();
  return {
    document: () => doc,
    ready: () => true,
    save: async (update) => {
      doc = update(doc);
      listeners.forEach((fn) => fn());
      return doc;
    },
    subscribe: (fn) => (listeners.add(fn), () => void listeners.delete(fn)),
  };
};
