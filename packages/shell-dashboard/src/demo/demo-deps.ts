import type { EventSourceLike, ShellDeps } from '@agentage/shell-core';
import {
  DEMO_DISCOVERY,
  DEMO_EMPTY,
  DEMO_PREINSTALLED,
  DEMO_SESSION,
  DEMO_SIGNED_OUT,
  DEMO_SIGN_OUT,
} from './demo-data.js';
import { currentScenario, setScenario, type Scenario } from './demo-scenario.js';
import { DEMO_APPS } from './demo-apps.js';
import { demoHostKind } from './demo-host.js';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

const quiet: EventSourceLike = {
  readyState: 1,
  addEventListener: () => undefined,
  close: () => undefined,
};

const NOT_SIGNED_IN = { success: false, error: { code: 'UNAUTHORIZED', message: 'Not signed in' } };

// The account app's two 401s: an expired session (the user is gone), and one the session survives.
const unauthorized = (url: string) => {
  if (url.endsWith('/api/account/expired')) setScenario('signed-out');
  return json(NOT_SIGNED_IN, 401);
};

const DISCOVERY: Partial<Record<Scenario, unknown>> = {
  empty: DEMO_EMPTY,
  preinstalled: DEMO_PREINSTALLED,
};

// The host feeds and app modules from memory: demo mode makes no network call.
export const demoDeps = (): ShellDeps => ({
  fetch: async (input) => {
    const url = String(input instanceof Request ? input.url : input);
    const scenario = currentScenario();
    if (url.endsWith('/.well-known/agentage-host.json'))
      return json(DISCOVERY[scenario] ?? DEMO_DISCOVERY);
    if (url.endsWith('/shell/session')) {
      // Signed out starts on a cloud host: the page of a local host in a browser has no link.
      return scenario === 'signed-out'
        ? json({ ...DEMO_SIGNED_OUT, host: { kind: demoHostKind('cloud') } })
        : json({ ...DEMO_SESSION, host: { kind: demoHostKind() } });
    }
    if (/\/api\/account\/(expired|denied)$/.test(url)) return unauthorized(url);
    if (url === DEMO_SIGN_OUT) return (setScenario('signed-out'), json({ success: true }));
    return json({ success: false, error: { code: 'demo', message: 'Not in the demo' } }, 404);
  },
  events: () => quiet,
  importModule: async (url) => {
    const App = DEMO_APPS[url.replace(/^demo:/, '')];
    if (!App) throw new Error(`${url} is not a demo app`);
    return { default: App };
  },
});
