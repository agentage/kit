import { act, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type {
  AppContextValue,
  AppRoute,
  AppUser,
  AsideKey,
  BottomBar,
  HostAdapter,
  HostInfo,
  Notice,
  MenuEntry,
  NavSection,
  PageLink,
  RegionHost,
  RegionName,
  StateStore,
} from './app.types.js';
import { AppContext } from './context.js';
import { createStateStore } from './state-store.js';

export interface TestCall {
  id: string;
  path: string;
  method: string;
  headers: Record<string, string>;
  body?: unknown;
}

// What a test reads back after the app ran: notices, api calls, the aside and pages it asked for.
export interface TestRecord {
  notices: Notice[];
  calls: TestCall[];
  aside: AsideKey | null;
  pages: string[];
  pageLinks: PageLink[];
  menu: MenuEntry[] | null;
  navSection: NavSection | null;
  navGroups: NavSection[] | null;
  bottomBar: BottomBar | null;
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

const REGIONS: RegionName[] = ['lead', 'actions', 'aside', 'notices', 'bottom', 'side'];
const TEST_USER: AppUser = { id: 'u-test', name: 'Test User' };
const NO_SCOPES: string[] = [];
const TEST_AT: HostInfo = { kind: 'local', url: 'http://127.0.0.1:4243' };
const HOME: AppRoute = { path: '', query: {} };
const echo = (call: TestCall): unknown => ({ path: call.path });

export const createTestRecord = (): TestRecord => ({
  notices: [],
  calls: [],
  aside: null,
  pages: [],
  pageLinks: [],
  menu: null,
  navSection: null,
  navGroups: null,
  bottomBar: null,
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

const testShell = (record: TestRecord): AppContextValue['shell'] => ({
  notify: (n) => void record.notices.push(n),
  openAside: (key) => void (record.aside = key),
  closeAside: () => void (record.aside = null),
  navigate: (page) => void record.pages.push(page),
  setPages: (pages) => void (record.pageLinks = pages),
  setMenu: (items) => void (record.menu = items),
  setNavSection: (section) => void (record.navSection = section),
  setNav: (groups) => void (record.navGroups = groups),
  setBottomBar: (bar) => void (record.bottomBar = bar),
});

const useRegionHost = (): [RegionHost, (name: RegionName) => (el: HTMLElement | null) => void] => {
  const [nodes] = useState(() => new Map<RegionName, HTMLElement>());
  const [listeners] = useState(() => new Set<() => void>());
  const host = useMemo<RegionHost>(
    () => ({
      node: (name) => nodes.get(name) ?? null,
      subscribe: (fn) => (listeners.add(fn), () => void listeners.delete(fn)),
    }),
    [nodes, listeners]
  );
  const ref = (name: RegionName) => (el: HTMLElement | null) => {
    if (el) nodes.set(name, el);
    else nodes.delete(name);
    listeners.forEach((fn) => fn());
  };
  return [host, ref];
};

// A small shell for unit tests of an app: the six regions as divs and an in-memory host.
export const TestHost = (props: TestHostProps) => {
  const [record] = useState(() => props.record ?? createTestRecord());
  const [store] = useState(() => props.store ?? createStateStore());
  const [regions, regionRef] = useRegionHost();
  const { id, user = TEST_USER, scopes = NO_SCOPES, reply = echo, route = HOME } = props;
  const { version = '0.0.0', at = TEST_AT } = props;
  const value = useMemo<AppContextValue>(
    () => ({
      id,
      route,
      store,
      regions,
      host: { ...at, version, user, scopes, request: testRequest(record, reply) },
      shell: testShell(record),
    }),
    [id, route, store, regions, user, scopes, record, reply, version, at]
  );
  return (
    <AppContext.Provider value={value}>
      <div data-region="main">{props.children}</div>
      {REGIONS.map((name) => (
        <div key={name} data-region={name} ref={regionRef(name)} />
      ))}
    </AppContext.Provider>
  );
};

export type MountOptions = Omit<TestHostProps, 'children' | 'id' | 'record'> & { id?: string };

// record: what the app did (api calls, notices, pages); el: the element that holds it.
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

const found = (node: Element | null | undefined, what: string): HTMLElement => {
  if (!node) throw new Error(`${what}: no such element`);
  return node as HTMLElement;
};

export const click = (node: Element | null | undefined): Promise<void> =>
  act(async () => found(node, 'click').click());

// Sets the value of an input and fires the event React listens to.
export const type = async (input: Element | null | undefined, value: string): Promise<void> => {
  const field = found(input, 'type') as HTMLInputElement;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  await act(async () => {
    set?.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
};

// Opens a Select by its trigger (role combobox) and picks the option whose text has `text`.
export const pick = async (trigger: Element | null | undefined, text: string): Promise<void> => {
  await click(trigger);
  const options = [...document.querySelectorAll('[role="option"]')];
  await click(options.find((o) => o.textContent?.includes(text)));
};
