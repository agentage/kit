import { type IncomingMessage, request, type ServerResponse } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { fakeAuth, SESSION } from './test-support/cloud-host.js';
import {
  closeUpstreams,
  cloudEnv,
  docOf,
  OWN,
  OWN_HOST,
  type Rows,
  startCloud,
  type Started,
  upstream,
} from './test-support/cloud-start.js';
import { exchangeAuth, ISSUER, jwtOf, xtOf } from './test-support/exchange-auth.js';

let host: Started | undefined;
afterEach(async () => {
  await host?.stop();
  host = undefined;
  closeUpstreams();
});

const RUNS = '/agent/cloud/ask/runs';
const PAGE = { cookie: SESSION, origin: OWN, 'sec-fetch-site': 'same-origin' };
const codeOf = (body: string) => (JSON.parse(body) as { error: { code: string } }).error.code;

// cloud: a public api; mcponly: no api part; shy: an internal api; gone: its upstream refuses.
const start = async (fetcher: typeof fetch, flag = '1') => {
  const cloud = await upstream(docOf('cloud', ['api']));
  const mcponly = await upstream(docOf('mcponly', ['mcp']));
  const shy = await upstream(docOf('shy', ['api']));
  const extensions: Rows['extensions'] = [
    { id: 'cloud', expose: { api: 'public' } },
    { id: 'mcponly', expose: { mcp: 'public' } },
    { id: 'shy', expose: { api: 'internal' } },
    { id: 'gone', expose: { api: 'public' } },
  ];
  const upstreams = [
    { id: 'cloud', address: cloud.address },
    { id: 'mcponly', address: mcponly.address },
    { id: 'shy', address: shy.address },
    { id: 'gone', address: 'http://127.0.0.1:1' },
  ];
  const env = { AGENTAGE_ISSUER: ISSUER, AGENTAGE_EXCHANGE_ALL: flag };
  host = await startCloud(await cloudEnv({ extensions, upstreams }, env), { fetcher });
  return { cloud, mcponly, shy, call: host.call, port: host.port };
};

// Takes the agent calls of an upstream; its discovery document and /health answer as before.
const onAgent =
  (answer: (req: IncomingMessage, res: ServerResponse) => void) =>
  (req: IncomingMessage, res: ServerResponse) => {
    if (!req.url?.startsWith('/agent/')) return false;
    answer(req, res);
    return true;
  };

const echo = onAgent((req, res) => {
  let body = '';
  req.on('data', (c: Buffer) => (body += c.toString()));
  req.on('end', () => {
    const { method, url, headers } = req;
    res.writeHead(201).end(JSON.stringify({ method, url, headers, body }));
  });
});

interface Echo {
  method: string;
  url: string;
  headers: Record<string, string>;
  body: string;
}

describe('/agent/{id}/* goes to the api part of the extension', () => {
  it.each([
    ['1', () => exchangeAuth().fetcher, `Bearer ${xtOf('cloud', 1)}`],
    ['0', () => fakeAuth().fetcher, 'Bearer aga_cloud.p.s'],
  ])('exchange-all %s: a POST with a cookie gets a token of the id', async (flag, auth, token) => {
    const { cloud, call } = await start(auth(), flag);
    cloud.custom = echo;
    const headers = { ...PAGE, 'idempotency-key': 'k1', accept: 'text/event-stream' };
    const body = '{"input":{"question":"ping"}}';
    const res = await call(`${RUNS}?x=1`, { method: 'POST', headers, body });
    const seen = JSON.parse(res.body) as Echo;
    expect([res.status, seen.method, seen.url, seen.body]).toEqual([
      201,
      'POST',
      `${RUNS}?x=1`,
      body,
    ]);
    expect(seen.headers).toMatchObject({
      authorization: token,
      'idempotency-key': 'k1',
      accept: 'text/event-stream',
    });
    expect(seen.headers).not.toHaveProperty('cookie');
  });

  it.each(['1', '0'])('exchange-all %s: a cookie of a foreign page is a 403', async (flag) => {
    const auth = flag === '1' ? exchangeAuth() : fakeAuth();
    const { cloud, call } = await start(auth.fetcher, flag);
    const headers = { ...PAGE, origin: 'https://other.example.com' };
    const res = await call(RUNS, { method: 'POST', headers });
    expect([res.status, codeOf(res.body), cloud.seen]).toEqual([403, 'FORBIDDEN', []]);
  });

  it('a bearer is swapped as on /api; with the exchange off a PAT passes as sent', async () => {
    const authorization = `Bearer aga_${jwtOf({ jti: `tok_${'a'.repeat(20)}` })}`;
    const headers = { authorization };
    const on = await start(exchangeAuth().fetcher);
    await on.call(`${RUNS}/r1`, { method: 'DELETE', headers });
    expect(on.cloud.seen[0]).toMatchObject({
      method: 'DELETE',
      url: `${RUNS}/r1`,
      headers: { authorization: `Bearer ${xtOf('cloud', 1)}` },
    });
    await host!.stop();
    const off = await start(fakeAuth().fetcher, '0');
    await off.call('/agent/cloud', { headers });
    expect(off.cloud.seen[0]).toMatchObject({ url: '/agent/cloud', headers });
  });

  it('an anonymous request goes on with no credential: the part answers as on /api', async () => {
    const auth = exchangeAuth();
    const { cloud, call } = await start(auth.fetcher);
    cloud.custom = (req, res) => {
      if (!/^\/(agent|api)\//.test(req.url ?? '')) return false;
      const status = req.headers.authorization ? 200 : 401;
      res.writeHead(status, { 'www-authenticate': 'Bearer x="part"' }).end('no token');
      return true;
    };
    const [agent, api] = [await call(RUNS), await call('/api/cloud/x')];
    const seen = ({ status, headers, body }: typeof api) => [
      status,
      headers['www-authenticate'],
      body,
    ];
    expect(seen(agent)).toEqual([401, 'Bearer x="part"', 'no token']);
    expect([seen(agent), auth.calls.length]).toEqual([seen(api), 0]);
  });
});

describe('an agent event stream', () => {
  it('passes each chunk as it comes; the upstream closes when the client leaves', async () => {
    const { cloud, port } = await start(exchangeAuth().fetcher);
    let up: ServerResponse | undefined;
    let after: unknown;
    const left = new Promise<void>((resolve) => {
      cloud.custom = onAgent((req, res) => {
        [up, after] = [res, req.headers['last-event-id']];
        res.on('close', resolve);
        res.writeHead(200, { 'content-type': 'text/event-stream' }).write('id: 1\n\n');
      });
    });
    const headers = { host: OWN_HOST, 'last-event-id': '7' };
    const req = request({ host: '127.0.0.1', port, path: `${RUNS}/r1/events`, headers }).end();
    const res = await new Promise<IncomingMessage>((resolve) => req.on('response', resolve));
    const next = () => new Promise<string>((resolve) => res.once('data', (c) => resolve(`${c}`)));
    expect([res.headers['content-type'], await next(), after]).toEqual([
      'text/event-stream',
      'id: 1\n\n',
      '7',
    ]);
    // The second event is written only after the client has the first.
    const second = next();
    up!.write('id: 2\n\n');
    expect(await second).toBe('id: 2\n\n');
    expect(up!.writableFinished).toBe(false);
    res.on('error', () => undefined);
    req.destroy();
    await left;
  });
});

describe('agent paths with no answer of a part', () => {
  it.each([
    '/agent/nosuch',
    '/agent/nosuch/ask/runs',
    '/agent/mcponly/ask/runs',
    '/agent/shy/ask/runs',
    '/agent/_runs',
    '/agent',
  ])('%s is 404 NOT_FOUND and reaches no upstream', async (path) => {
    const { cloud, mcponly, shy, call } = await start(exchangeAuth().fetcher);
    const res = await call(path, { headers: PAGE });
    expect([res.status, codeOf(res.body)]).toEqual([404, 'NOT_FOUND']);
    expect([...cloud.seen, ...mcponly.seen, ...shy.seen]).toEqual([]);
  });

  it('a 404 of the part passes unchanged; a part that is not running is a 503', async () => {
    const { cloud, call } = await start(exchangeAuth().fetcher);
    cloud.custom = onAgent((_req, res) => void res.writeHead(404).end('no such run'));
    const res = await call(`${RUNS}/none`);
    expect([res.status, res.body]).toEqual([404, 'no such run']);
    const gone = await call('/agent/gone');
    expect([gone.status, gone.headers['retry-after']]).toEqual([503, '5']);
  });
});
