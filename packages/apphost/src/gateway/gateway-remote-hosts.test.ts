import { type RequestOptions } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  closeUpstreams,
  cloudEnv,
  CORE,
  startCloud,
  type Started,
} from '../test-support/cloud-start.js';
import { exchangeAuth, ISSUER, xtOf } from '../test-support/exchange-auth.js';
import { askerOf, LOCAL, type Part, partOf, PAT, rowsOf, SENT } from '../test-support/mcp-part.js';

// The names of the site on loopback: a TLS call to a name goes to the program that plays it.
const site = vi.hoisted(() => ({ ports: new Map<string, number>(), asked: [] as string[] }));
vi.mock('node:https', async (original) => {
  const { request } = await import('node:http');
  type Tls = { host: string; port: number; servername: string } & RequestOptions;
  const toLocal = ({ host, port, servername: _sni, headers, ...o }: Tls) => {
    site.asked.push(`${host}:${port}`);
    const local = { host: '127.0.0.1', port: site.ports.get(host) ?? 1 };
    return request({ ...o, ...local, headers: { ...(headers as object), host } });
  };
  return { ...(await original<object>()), request: toLocal };
});

const CORE_NAME = new URL(CORE).hostname;
const CATALOG_NAME = CORE_NAME.replace(/^core\./, 'catalog.');

const hosts: Started[] = [];
afterEach(async () => {
  await Promise.all(hosts.splice(0).map((h) => h.stop()));
  closeUpstreams();
  site.ports.clear();
  site.asked.length = 0;
});

const started = async (...o: Parameters<typeof startCloud>) => {
  const host = await startCloud(...o);
  hosts.push(host);
  return host;
};

// A real program under a name of the site; all: AGENTAGE_EXCHANGE_ALL and accepts, as on core.
const receiver = async (name: string, part: Part, all: boolean) => {
  const auth = exchangeAuth();
  const rows = { ...rowsOf([part]), ...(all && { accepts: [part.id] }) };
  const own = { AGENTAGE_URL: `https://${name}`, AGENTAGE_EXCHANGE_ALL: all ? '1' : '0' };
  const host = await started(await cloudEnv(rows, { ...LOCAL, ...own }), { fetcher: auth.fetcher });
  site.ports.set(name, host.port);
  return auth;
};

// near runs here, market on core, catalog on the host catalog, which has the exchange off.
const estate = async () => {
  const near = await partOf('near');
  const market = await partOf('market', ['api', 'mcp']);
  const catalog = await partOf('catalog', ['api', 'mcp']);
  const far = [
    await receiver(CORE_NAME, market, true),
    await receiver(CATALOG_NAME, catalog, false),
  ];
  const auth = exchangeAuth();
  const fetched: string[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const port = site.ports.get(url.hostname);
    if (url.origin === ISSUER) return auth.fetcher(input, init);
    fetched.push(url.href);
    return fetch(`http://127.0.0.1:${port ?? 1}${url.pathname}${url.search}`, init);
  };
  const remotes = ['market', { id: 'catalog', origin: '{catalog}' }];
  const gateway = { enabled: true, sources: ['near', 'market', 'catalog'] };
  const env = await cloudEnv({ ...rowsOf([near]), remotes, gateway }, LOCAL);
  const { call } = await started(env, { fetcher });
  return { market, catalog, far, auth, fetched, call, ...askerOf(call) };
};
type Estate = Awaited<ReturnType<typeof estate>>;

const tokenFor = ({ auth }: Estate, id: string) =>
  `Bearer ${xtOf(id, auth.calls.findIndex(({ body }) => body.extension === id) + 1)}`;

describe('two remotes on two hosts of the site', () => {
  it('/mcp lists and calls each one at its own host, with a token of its own id only', async () => {
    const all = await estate();
    expect(await all.names()).toEqual(['catalog_a', 'market_a', 'near_a']);
    expect([...site.asked].sort()).toEqual([`${CATALOG_NAME}:443`, `${CORE_NAME}:443`]);
    for (const part of [all.market, all.catalog]) {
      const { id, calls } = part;
      expect((await all.ask('tools/call', { name: `${id}_a` })).result).toEqual({ from: id });
      expect(calls.map(({ method }) => method)).toEqual(['tools/list', 'tools/call']);
      const sent = calls.map(({ headers }) => [headers['authorization'], headers['cookie']]);
      expect(sent).toEqual([1, 2].map(() => [tokenFor(all, id), undefined]));
      expect(JSON.stringify(calls)).not.toContain(PAT.slice(4));
    }
    expect(all.far.map(({ calls }) => calls)).toEqual([[], []]);
  });

  it('/api/{id} goes to its own host, with a token of its own id only', async () => {
    const all = await estate();
    const headers = { authorization: SENT.authorization };
    for (const part of [all.market, all.catalog]) {
      const { id, up } = part;
      expect((await all.call(`/api/${id}/x?a=1`, { headers })).status).toBe(200);
      const seen = up.seen.map((s) => [s.url, s.headers.authorization]);
      expect(seen).toEqual([[`/api/${id}/x?a=1`, tokenFor(all, id)]]);
    }
    expect(all.fetched).toEqual([
      `https://${CORE_NAME}/api/market/x?a=1`,
      `https://${CATALOG_NAME}/api/catalog/x?a=1`,
    ]);
  });

  it.each([
    ['catalog', CATALOG_NAME, 'market'],
    ['core', CORE_NAME, 'catalog'],
  ])('%s down: its tools are left out, the other ones work', async (name, down, other) => {
    const all = await estate();
    site.ports.delete(down);
    const gone = other === 'market' ? 'catalog' : 'market';
    expect(await all.names()).toEqual([`${other}_a`, 'near_a'].sort());
    expect((await all.ask('tools/call', { name: `${gone}_a` })).result).toMatchObject({
      isError: true,
    });
    expect((await all.ask('tools/call', { name: `${other}_a` })).result).toEqual({ from: other });
    const answer = await all.call(`/api/${gone}/x`);
    expect([answer.status, answer.headers['retry-after']]).toEqual([503, '5']);
    expect(answer.body).toContain(`${name} did not answer`);
    expect((await all.call(`/api/${other}/x`)).status).toBe(200);
  });
});
