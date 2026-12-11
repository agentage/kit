import { act, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type {
  AppContextValue,
  AppRoute,
  ActionItem,
  AppUser,
  HostAdapter,
  HostInfo,
  Notice,
  PageLink,
  RegionHost,
  RegionInfo,
  RegionName,
  StateStore,
} from './app.types.js';
import { AppContext } from './context.js';
import { createStateStore } from './state-store.js';
import { createTestSlots, TestSlotNodes, type SlotRecord, type TestSlots } from './test-slots.js';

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
}

export interface TestHostProps {
  id: string;
  children: ReactNode;
  user?: AppUser | null;
  scopes?: string[];
  // C7 `extension.version` and `host`; defaults 0.0.0 and a local host.
  version?: string;
  at?: HostInfo;
  // The api reply for a path in an ok envelope (default: `{ path }`); a Response goes as it is.
  reply?: (call: TestCall) => unknown;
  record?: TestRecord;
  store?: StateStore;
  route?: AppRoute;
}

const REGIONS: RegionName[] = ['lead', 'side', 'nav', 'bottom'];
const TEST_USER: AppUser = { id: 'u-test', name: 'Test User' };
const NO_SCOPES: string[] = [];
const TEST_AT: HostInfo = { kind: 'local', url: 'http://127.0.0.1:4243' };
const HOME: AppRoute = { path: '', query: {} };
const echo = (call: TestCall): unknown => ({ path: call.path });

export const createTestRecord = (): TestRecord => ({
  notices: [],
  calls: [],
  pages: [],
  pageLinks: null,
  actions: null,
  bottom: null,
  popup: null,
  tabs: [],
});

const testRequest =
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

const testShell = (record: TestRecord, slots: TestSlots): AppContextValue['shell'] => ({
  ...slots.port,
  notify: (n) => void record.notices.push(n),
  navigate: (page) => void record.pages.push(page),
  setPages: (pages) => void (record.pageLinks = pages),
  setActions: (items) => void (record.actions = items),
});

// The bottom bar is the info of the last mounted bottom Region; it goes when that one unmounts.
const register =
  (record: TestRecord): RegionHost['register'] =>
  (name, info) => {
    if (name !== 'bottom') return () => undefined;
    const own = { ...info };
    record.bottom = own;
    return () => void (record.bottom === own && (record.bottom = null));
  };

const useRegionHost = (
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

// A small shell for unit tests of an app: main and the four regions, the open popup and tabs as divs.
export const TestHost = (props: TestHostProps) => {
  const [record] = useState(() => props.record ?? createTestRecord());
  const [store] = useState(() => props.store ?? createStateStore());
  const [slots] = useState(() => createTestSlots(props.id, record));
  const [regions, regionRef] = useRegionHost(slots, record);
  const { id, user = TEST_USER, scopes = NO_SCOPES, reply = echo, route = HOME } = props;
  const { version = '0.0.0', at = TEST_AT } = props;
  const value = useMemo<AppContextValue>(
    () => ({
      id,
      route,
      store,
      regions,
      host: { ...at, version, user, scopes, request: testRequest(record, reply) },
      shell: testShell(record, slots),
    }),
    [id, route, store, regions, user, scopes, record, reply, version, at, slots]
  );
  return (
    <AppContext.Provider value={value}>
      <div data-region="main">{props.children}</div>
      {REGIONS.map((name) => (
        <div key={name} data-region={name} ref={regionRef(name)} />
      ))}
      <TestSlotNodes id={id} slots={slots} record={record} />
    </AppContext.Provider>
  );
};

export type MountOptions = Omit<TestHostProps, 'children' | 'id' | 'record'> & { id?: string };

// record: what the app did (api calls, notices, pages, what it set); el: the element that holds it.
export interface Mounted {
  record: TestRecord;
  el: HTMLElement;
}

const roots: Root[] = [];

// Unmounts every app that mount() rendered; call it in afterEach.
export const cleanup = (): void => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  document.body.innerHTML = '';
};

// Renders the app in a test host and waits for its first api calls; `reply` answers each call.
export const mount = async (app: ReactElement, options: MountOptions = {}): Promise<Mounted> => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const { id = 'test', ...host } = options;
  const record = createTestRecord();
  const el = document.body.appendChild(document.createElement('div'));
  const root = createRoot(el);
  roots.push(root);
  await act(async () =>
    root.render(
      <TestHost {...host} id={id} record={record}>
        {app}
      </TestHost>
    )
  );
  return { record, el };
};

export { click, pick, type } from './test-actions.js';
