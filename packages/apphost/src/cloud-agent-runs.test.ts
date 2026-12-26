import { type RequestListener } from 'node:http';
import express from 'express';
import { afterEach, describe, expect, it } from 'vitest';
import { createMemoryRunStore } from '@agentage/extension/agents';
import { createAgentRoutes, createLog, errorHandler, fail } from '@agentage/extension/internal';
import { fakeAuth, SESSION } from './test-support/cloud-host.js';
import {
  closeUpstreams,
  cloudEnv,
  docOf,
  OWN,
  startCloud,
  type Started,
  upstream,
} from './test-support/cloud-start.js';
import { exchangeAuth, ISSUER, xtOf } from './test-support/exchange-auth.js';

let host: Started | undefined;
afterEach(async () => {
  await host?.stop();
  host = undefined;
  closeUpstreams();
});

const PATH = '/agent/_runs';
const PAGE = { cookie: SESSION, origin: OWN, 'sec-fetch-site': 'same-origin' };
const runId = (minute: number) => `run_${String(minute).padStart(12, '0')}`;
const agentOf = (id: string) => ({
  ...{ id: `${id}/ask`, name: 'ask', title: 'Ask', description: 'Asks', tools: [], model: 'fast' },
  surface: { cli: true, panel: false, tool: false },
  hash: `sha256:${'a'.repeat(64)}`,
});

// The run routes of the kit over a run for each minute; `tokens` are the ones that came.
const serviceOf = (id: string) => {
  const store = createMemoryRunStore();
  const tokens: string[] = [];
  const state = { status: 0, hang: false };
  const add = (minute: number) => {
    const at = new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();
    const model = { provider: 'fake' as const, name: 'fake' };
    const of = { agent: `${id}/ask`, version: '1.0.0', hash: 'h', where: 'cloud' as const, model };
    return store.append(runId(minute), {
      ...{ type: 'run.started', seq: 1, at, run: runId(minute), ...of },
    });
  };
  const callerOf = (req: express.Request) => void tokens.push(req.get('authorization') ?? '');
  const none = async () => Promise.reject(new Error('not used'));
  const app = express();
  app.use((_req, _res, next) => {
    if (state.hang) return;
    next(state.status ? Object.assign(fail('FORBIDDEN', 'no'), { status: state.status }) : null);
  });
  const runner = { handle: () => undefined, subscribe: none };
  const runsOf = () => ({ store, notes: new Map() });
  const agents = { rows: async () => [], find: none };
  const routes = { agents, runner, engine: none, callerOf, runsOf, start: none };
  app.use(createAgentRoutes({ ...routes, hostRuns: false }));
  app.use(errorHandler(createLog({ extension: id, part: 'api' }, () => undefined)));
  return { add, app: app as RequestListener, state, tokens };
};
type Service = ReturnType<typeof serviceOf>;

const upstreamOf = async (id: string, service?: Service) => {
  const doc = docOf(id, ['api']);
  const up = await upstream(service ? { ...doc, agents: [agentOf(id)] } : doc);
  up.custom = (req, res) => {
    if (!service || !req.url?.startsWith('/agent/')) return false;
    service.app(req, res);
    return true;
  };
  return { id, address: up.address };
};

// one and two serve agents, plain does not; one has the runs of the odd minutes, two of the even ones.
const start = async (status?: Parameters<typeof exchangeAuth>[0], flag = '1') => {
  const [one, two] = [serviceOf('one'), serviceOf('two')];
  for (const minute of [1, 2, 3, 4, 5]) await (minute % 2 ? one : two).add(minute);
  const serving = [upstreamOf('one', one), upstreamOf('two', two), upstreamOf('plain')];
  const upstreams = await Promise.all(serving);
  const extensions = upstreams.map(({ id }) => ({ id, expose: { api: 'public' } }));
  const env = { AGENTAGE_ISSUER: ISSUER, AGENTAGE_EXCHANGE_ALL: flag };
  const { fetcher, calls } =
    flag === '1' ? exchangeAuth(status) : { ...fakeAuth(status), calls: [] };
  host = await startCloud(await cloudEnv({ extensions, upstreams }, env), { fetcher });
  const read = async (query = '', headers: Record<string, string> = PAGE) => {
    const res = await host!.call(`${PATH}${query}`, { headers });
    const { data = [], meta, error } = JSON.parse(res.body);
    const minutes = data.map(({ id }: { id: string }) => Number(id.slice(4)));
    return { status: res.status, headers: res.headers, data, minutes, meta, code: error?.code };
  };
  return { one, two, read, calls };
};

describe('GET /agent/_runs of a cloud host', () => {
  it('merges the runs of each extension, newest first, each with its own token', async () => {
    const { one, two, read, calls } = await start();
    const all = await read();
    expect([all.status, all.minutes]).toEqual([200, [5, 4, 3, 2, 1]]);
    expect(all.meta).toEqual({ nextCursor: null, total: 5 });
    expect(all.headers['cache-control']).toBe('no-store');
    expect(all.data[0]).toMatchObject({ agent: 'one/ask', status: 'running', trigger: 'manual' });
    expect(calls.map(({ body }) => body.extension).toSorted()).toEqual(['one', 'two']);
    const n = (id: string) => calls.findIndex(({ body }) => body.extension === id) + 1;
    expect(one.tokens).toEqual([`Bearer ${xtOf('one', n('one'))}`]);
    expect(two.tokens).toEqual([`Bearer ${xtOf('two', n('two'))}`]);
  });

  it('gives each run once over the pages, also with a new run between them', async () => {
    const { one, read } = await start();
    const first = await read('?limit=2');
    expect([first.minutes, first.meta.total]).toEqual([[5, 4], 5]);
    await one.add(9);
    const second = await read(`?limit=2&cursor=${first.meta.nextCursor}`);
    const third = await read(`?limit=2&cursor=${second.meta.nextCursor}`);
    expect([second.minutes, third.minutes, third.meta.nextCursor]).toEqual([[3, 2], [1], null]);
  });

  it.each(['1', '0'])('exchange-all %s: passes the filters on', async (flag) => {
    const { read } = await start(undefined, flag);
    const two = await read('?agent=two/ask');
    expect([two.minutes, two.meta.total]).toEqual([[4, 2], 2]);
    expect((await read('?status=failed')).minutes).toEqual([]);
  });

  it.each(['?limit=0', '?status=nope', '?cursor=x', '?cursor=eyJvbmUiOiJ4In0'])(
    'refuses %s',
    async (query) => {
      const { read } = await start();
      expect(await read(query)).toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
    }
  );
});

describe('an extension that gives no runs', () => {
  it.each([
    ['fails', { status: 500 }],
    ['does not answer', { hang: true }],
    ['refuses the token', { status: 401 }],
  ])('is left out and named when it %s; its runs come when it is back', async (_why, state) => {
    const { two, read } = await start();
    const first = await read('?limit=2');
    Object.assign(two.state, state);
    const second = await read(`?limit=1&cursor=${first.meta.nextCursor}`);
    expect([second.minutes, second.meta.failed]).toEqual([[3], ['two']]);
    Object.assign(two.state, { status: 0, hang: false });
    const third = await read(`?cursor=${second.meta.nextCursor}`);
    expect([third.minutes, third.meta]).toEqual([[2, 1], { nextCursor: null, total: 5 }]);
  });

  it.each(['1', '0'])(
    'exchange-all %s: is left out with no name when the caller may not read it',
    async (flag) => {
      const { two, read } = await start((_input, id) => (id === 'one' ? 201 : 403), flag);
      const { minutes, meta } = await read();
      expect([minutes, meta, two.tokens]).toEqual([[5, 3, 1], { nextCursor: null, total: 3 }, []]);
    }
  );

  it('is left out in the same way when it refuses the scope itself', async () => {
    const { two, read } = await start();
    two.state.status = 403;
    expect(await read()).toMatchObject({ minutes: [5, 3, 1], meta: { total: 3 } });
  });
});

describe('a caller with no access', () => {
  it('gets a 401 with a challenge for no token, and no extension is asked', async () => {
    const { one, read, calls } = await start();
    const { status, code, headers } = await read('', {});
    expect([status, code, one.tokens, calls]).toEqual([401, 'UNAUTHORIZED', [], []]);
    expect(headers['www-authenticate']).toMatch(/^Bearer resource_metadata=/);
  });

  it('gets the refusal, not an empty list, for a bad token or no extension to read', async () => {
    for (const flag of ['1', '0']) {
      const { read } = await start(() => 401, flag);
      expect(await read()).toMatchObject({ status: 401, code: 'UNAUTHORIZED' });
      await host!.stop();
    }
    const { read } = await start(() => 403);
    expect(await read()).toMatchObject({ status: 403, code: 'FORBIDDEN' });
  });

  it('gets a 401 when every extension refuses the token, also beside a 403', async () => {
    const { one, two, read } = await start();
    two.state.status = 401;
    for (const status of [401, 403]) {
      one.state.status = status;
      expect(await read()).toMatchObject({ status: 401, code: 'UNAUTHORIZED' });
    }
  });

  it('gets a 403 for a cookie from a page of another origin', async () => {
    const { one, read } = await start();
    const { status } = await read('', { ...PAGE, origin: 'https://other.example.com' });
    expect([status, one.tokens]).toEqual([403, []]);
  });
});
