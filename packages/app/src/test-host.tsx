import { act, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type {
  AppContextValue,
  AppRoute,
  AppUser,
  PreferencesPort,
  RegionName,
  StateStore,
} from './app.types.js';
import { AppContext } from './context.js';
import type { HostInfo, Layout, Platform } from './host.js';
import { createStateStore } from './state-store.js';
import {
  createTestPreferences,
  createTestRecord,
  testAuth,
  testRequest,
  testShell,
  useRegionHost,
  useTestView,
  type TestCall,
  type TestRecord,
} from './test-parts.js';
import { createTestSlots, TestSlotNodes, type TestTab } from './test-slots.js';

export { createTestPreferences, createTestRecord, type TestCall, type TestRecord, type TestTab };

export interface TestHostProps {
  id: string;
  children: ReactNode;
  // null: signed out.
  user?: AppUser | null;
  scopes?: string[];
  // C7 `extension.version` and `host`; defaults 0.0.0 and a local host.
  version?: string;
  at?: HostInfo;
  // Defaults web and wide; a new `layout` renders the app again, as a window resize does.
  platform?: Platform;
  layout?: Layout;
  // The api reply for a path in an ok envelope (default: `{ path }`); a Response goes as it is.
  reply?: (call: TestCall) => unknown;
  record?: TestRecord;
  store?: StateStore;
  route?: AppRoute;
  // The app's preferences; default: in memory, empty and ready (createTestPreferences).
  prefs?: PreferencesPort;
}

const REGIONS: RegionName[] = ['lead', 'side', 'nav', 'bottom'];
const TEST_USER: AppUser = { id: 'u-test', name: 'Test User' };
const NO_SCOPES: string[] = [];
const TEST_AT: HostInfo = { kind: 'local', url: 'http://127.0.0.1:4243' };
const HOME: AppRoute = { path: '', query: {} };
const echo = (call: TestCall): unknown => ({ path: call.path });

// A small shell for unit tests of an app: main and the four regions, the open popup and tabs as divs.
export const TestHost = (props: TestHostProps) => {
  const [record] = useState(() => props.record ?? createTestRecord());
  const [store] = useState(() => props.store ?? createStateStore());
  const [slots] = useState(() => createTestSlots(props.id, record));
  const [prefs] = useState(() => props.prefs ?? createTestPreferences());
  const [regions, regionRef] = useRegionHost(slots, record);
  const { id, user = TEST_USER, scopes = NO_SCOPES, reply = echo, route = HOME } = props;
  const { version = '0.0.0', at = TEST_AT } = props;
  const view = useTestView(props.platform ?? 'web', props.layout ?? 'wide');
  const value = useMemo<AppContextValue>(
    () => ({
      id,
      route,
      store,
      regions,
      view,
      host: {
        ...at,
        version,
        user,
        scopes,
        request: testRequest(record, reply),
        ...testAuth(record),
      },
      shell: testShell(record, slots),
      prefs,
    }),
    [id, route, store, regions, view, user, scopes, record, reply, version, at, slots, prefs]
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
