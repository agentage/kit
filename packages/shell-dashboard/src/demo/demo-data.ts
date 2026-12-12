import type { Discovery, Session } from '@agentage/shell-core';
import type { ShellExtras } from '../frame/frame.types.js';
import { pickDemoHost } from './demo-host.js';
import type { Scenario } from './demo-scenario.js';

type NavItem = { title: string; path: string; icon?: string };
type Nav = (NavItem | { title: string; items: NavItem[] })[];
type Meta = { nav?: Nav; pinned?: boolean; settings?: { title?: string; path: string } };

// One extension row as discovery lists it; `meta` is the rest of its `agentage.app`.
const app = (id: string, title: string, icon: string, order: number, meta: Meta = {}) => ({
  id,
  version: id === 'memory' ? '0.2.0' : '0.1.4',
  app: { title, icon, order, entry: `demo:${id}`, ...meta },
});

// The items each extension declares under its row (agentage.app.nav in its package).
const MEMORY_NAV: Nav = [
  { title: 'Files', path: '', icon: 'folder' },
  { title: 'Graph', path: 'graph', icon: 'network' },
];
const FACTORY_NAV: Nav = [
  { title: 'Board', path: '' },
  {
    title: 'Runs',
    items: [
      { title: 'All runs', path: 'runs' },
      { title: 'Failed', path: 'failed' },
    ],
  },
];

export const DEMO_DISCOVERY: Discovery = {
  host: 'demo',
  extensions: [
    app('memory', 'Memory', 'brain', 1, { nav: MEMORY_NAV }),
    app('logs', 'Logs', 'list', 2),
    app('cloud', 'Cloud', 'cloud', 5),
    app('inbox', 'Inbox', 'bell', 10, { pinned: true }),
    app('factory', 'Automations', 'zap', 11, { pinned: true, nav: FACTORY_NAV }),
    app('market', 'Extensions market', 'store', 12, { pinned: true }),
    app('account', 'Account', 'users', 13, { settings: { path: '' } }),
  ],
};

// The extensions a host installs with the shell (demo data, not a manifest field).
const PREINSTALLED = ['inbox', 'factory', 'market', 'account'];

export const DEMO_PREINSTALLED: Discovery = {
  host: 'demo',
  extensions: DEMO_DISCOVERY.extensions.filter((x) => PREINSTALLED.includes(x.id)),
};

export const DEMO_USER_ID = 'usr_demo_7f3a9c21e4b8';

export const DEMO_SIGN_OUT = '/__demo/sign-out';

export const DEMO_SESSION: Session = {
  user: { id: DEMO_USER_ID, name: 'Demo User', email: 'demo@example.test' },
  host: { kind: 'local' },
  signOut: DEMO_SIGN_OUT,
};

// A host that sends no user: the sign-in link signs the demo user in again (the `full` scenario);
// `next` is where it returns, as on the auth page, so the shell can set it to the open page.
export const DEMO_SIGNED_OUT: Session = {
  user: null,
  host: { kind: 'local' },
  signIn: `/?scenario=full&next=${encodeURIComponent(`${globalThis.location?.origin}/`)}`,
};

export const DEMO_EMPTY: Discovery = { host: 'demo', extensions: [] };

const demoExtrasFull = (): ShellExtras => ({
  pickHost: pickDemoHost,
  states: {
    memory: { state: 'running' },
    logs: { state: 'running', at: '1m' },
    factory: { state: 'failed' },
    market: { state: 'running', at: '3h' },
    cloud: { state: 'stopped', at: '2d' },
    account: { state: 'running', at: '5d' },
    inbox: { state: 'running' },
  },
  tab: 'details',
});

// The empty and signed-out scenarios have no app state to show.
export const demoExtras = (scenario: Scenario = 'full'): ShellExtras =>
  scenario === 'full' ? demoExtrasFull() : { pickHost: pickDemoHost };
