import { afterEach, describe, expect, it } from 'vitest';
import {
  closeUpstreams,
  cloudEnv,
  docOf,
  startCloud,
  type Started,
  upstream,
} from './test-support/cloud-start.js';
import { exchangeAuth, ISSUER } from './test-support/exchange-auth.js';

let host: Started | undefined;
afterEach(async () => {
  await host?.stop();
  host = undefined;
  closeUpstreams();
});

// echo runs here; platform is a remote row on core (a loopback upstream).
const start = async () => {
  const echo = await upstream(docOf('echo', ['api', 'app']));
  const core = await upstream(docOf('platform'));
  const env = {
    AGENTAGE_ISSUER: ISSUER,
    AGENTAGE_EXCHANGE_ALL: '1',
    STUB_LOOPBACK_HTTP: '1',
    AGENTAGE_CORE_URL: core.address,
  };
  const rows = {
    extensions: [{ id: 'echo', expose: { api: 'public', app: 'public' } }],
    upstreams: [{ id: 'echo', address: echo.address }],
    remotes: ['platform'],
  };
  const auth = exchangeAuth();
  host = await startCloud(await cloudEnv(rows, env), { fetcher: auth.fetcher });
  return { call: host.call };
};

const COOKIE = { cookie: 'better-auth.session_token=s1.sig' };
const DUR = String.raw`dur=\d+\.\d`;
const timing = async (path: string, headers: Record<string, string> = COOKIE) =>
  String((await host!.call(path, { headers })).headers['server-timing']);

describe('Server-Timing: the exchange (hit or miss) and the upstream wait, durations only', () => {
  it('a local row: a miss asks auth, the next call is a hit; then the upstream wait', async () => {
    await start();
    const miss = new RegExp(`^exchange;${DUR};desc=miss, upstream;${DUR}$`);
    expect(await timing('/api/echo/x')).toMatch(miss);
    const hit = new RegExp(`^exchange;${DUR};desc=hit, upstream;${DUR}$`);
    expect(await timing('/api/echo/x')).toMatch(hit);
  });

  it('a remote row on core: the same two marks', async () => {
    await start();
    const both = new RegExp(`^exchange;${DUR};desc=miss, upstream;${DUR}$`);
    expect(await timing('/api/platform/preferences')).toMatch(both);
  });

  it('no credential: only the upstream wait, and no id, host or token in the value', async () => {
    await start();
    const value = await timing('/api/echo/x', {});
    expect(value).toMatch(new RegExp(`^upstream;${DUR}$`));
    expect(await timing('/app/echo/app-0123456789.js', {})).toMatch(/^upstream;/);
  });
});
