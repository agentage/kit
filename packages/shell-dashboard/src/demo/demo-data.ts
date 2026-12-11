import type { Discovery, Session } from '@agentage/shell-core';
import type { ShellExtras } from '../frame/frame.types.js';
import type { Scenario } from './demo-scenario.js';

type Nav = { title: string; path: string; icon?: string }[];

const app = (id: string, title: string, icon: string, order: number, nav?: Nav) => ({
  id,
  version: id === 'memory' ? '0.2.0' : '0.1.4',
  app: { title, icon, order, entry: `demo:${id}`, ...(nav && { nav }) },
});

// The items each extension declares under its row (agentage.app.nav in its package).
const MEMORY_NAV: Nav = [
  { title: 'Files', path: '', icon: 'folder' },
  { title: 'Graph', path: 'graph', icon: 'network' },
];
const FACTORY_NAV: Nav = [
  { title: 'Board', path: '' },
  { title: 'Runs', path: 'runs' },
  { title: 'Failed', path: 'failed' },
];

export const DEMO_DISCOVERY: Discovery = {
  host: 'demo',
  extensions: [
    app('memory', 'Memory', 'brain', 1, MEMORY_NAV),
    app('logs', 'Logs', 'list', 2),
    app('factory', 'Factory', 'zap', 3, FACTORY_NAV),
    app('market', 'Market', 'store', 4),
    app('cloud', 'Cloud', 'cloud', 5),
    app('account', 'Account', 'users', 6),
  ],
};

export const DEMO_USER_ID = 'usr_demo_7f3a9c21e4b8';

export const DEMO_SIGN_OUT = '/__demo/sign-out';

export const DEMO_SESSION: Session = {
  user: { id: DEMO_USER_ID, name: 'Demo User', email: 'demo@example.test' },
  host: { kind: 'local' },
  signOut: DEMO_SIGN_OUT,
};

// A host that sends no user: the sign-in link signs the demo user in again (the `full` scenario).
export const DEMO_SIGNED_OUT: Session = {
  user: null,
  host: { kind: 'local' },
  signIn: '/?scenario=full',
};

export const DEMO_EMPTY: Discovery = { host: 'demo', extensions: [] };

const demoExtrasFull = (): ShellExtras => ({
  demo: true,
  plan: 'Pro',
  userId: DEMO_USER_ID,
  hostKind: 'local',
  states: {
    memory: { state: 'running' },
    logs: { state: 'running', at: '1m' },
    factory: { state: 'failed' },
    market: { state: 'running', at: '3h' },
    cloud: { state: 'stopped', at: '2d' },
    account: { state: 'running', at: '5d' },
  },
  notices: [
    { app: 'market', text: 'logs 0.1.5 is available', kind: 'info' },
    { app: 'memory', text: 'Synced 12 notes from the cloud host', kind: 'ok' },
    { app: 'factory', text: 'The nightly build failed on step 3', kind: 'error' },
  ],
  tab: 'details',
  usage: {
    percent: 18,
    resets: 'Monday 00:00 UTC',
    days: [
      { day: 'Mon', calls: 420 },
      { day: 'Tue', calls: 610 },
      { day: 'Wed', calls: 380 },
      { day: 'Thu', calls: 720 },
      { day: 'Fri', calls: 260 },
      { day: 'Sat', calls: 90 },
      { day: 'Sun', calls: 40 },
    ],
    byApp: [
      { app: 'memory', calls: 1840, tokens: '412k' },
      { app: 'factory', calls: 512, tokens: '1.2M' },
      { app: 'logs', calls: 168, tokens: '38k' },
    ],
  },
});

// The empty and signed-out scenarios have no app state, notices or usage to show.
export const demoExtras = (scenario: Scenario = 'full'): ShellExtras =>
  scenario === 'full'
    ? demoExtrasFull()
    : { demo: true, hostKind: 'local', ...(scenario === 'empty' && { userId: DEMO_USER_ID }) };
