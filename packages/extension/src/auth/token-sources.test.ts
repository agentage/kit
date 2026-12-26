import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { type ApiContext } from '../api/routes.js';
import { createTestContext } from '../context/test-context.js';
import { guardOf } from '../host/host-env.js';
import { hostWith } from '../host/host-extension.js';
import { type McpContext } from '../mcp/tools.js';
import { HOSTED_MANIFEST } from '../test-support/hosted-fixture.js';
import { recordedLog } from '../test-support/http.js';
import { AUDIENCE, ORIGIN, startIssuer, type TestIssuer } from '../test-support/issuer.js';
import { API_MANIFEST, json, tempPackage } from '../test-support/packages.js';
import { startOn, type TestServer } from '../testing/test-server.js';
import { partAuth } from './part-auth.js';
import { createRevokedList } from './revoked.js';
import { tokenIdOf, tokenSourcesOf, withSources, type TokenCheck } from './token-check.js';
import { createTokenCheck, remoteKeys } from './verify-token.js';

const caller = () => ({ sub: 'usr_1', scopes: ['probe:read'] });
const WRONG = [null, 'memory', '', 7, true, {}, { 0: 'memory' }, [1], ['memory', 1], [['memory']]];

let issuer: TestIssuer;
beforeEach(async () => {
  issuer = await startIssuer();
});
afterEach(() => issuer.close());

describe('tokenSourcesOf', () => {
  it('reads the list kept beside a caller, and shows no field on the caller', () => {
    const limited = withSources(caller(), ['memory']);
    expect(tokenSourcesOf(limited)).toEqual(['memory']);
    expect(limited).toEqual(caller());
    expect(tokenSourcesOf(withSources(caller(), []))).toEqual([]);
  });

  it('is undefined with no claim, for a null caller and for a copy', () => {
    expect(tokenSourcesOf(withSources(caller(), undefined))).toBeUndefined();
    expect(tokenSourcesOf(null)).toBeUndefined();
    expect(tokenSourcesOf(undefined)).toBeUndefined();
    expect(tokenSourcesOf({ ...withSources(caller(), ['memory']) })).toBeUndefined();
  });

  it('a part cannot change the list', () => {
    const limited = withSources(caller(), ['memory']);
    expect(() => (tokenSourcesOf(limited) as string[]).push('market')).toThrow(TypeError);
    expect(tokenSourcesOf(limited)).toEqual(['memory']);
  });
});

describe('tokenSourcesOf on the caller of the token check', () => {
  let check: TokenCheck;
  beforeEach(async () => {
    const revoked = createRevokedList(issuer.url, recordedLog().log, () => 1_000_000);
    await revoked.refresh();
    const deps = { issuer: issuer.url, audience: AUDIENCE, id: 'probe', origin: ORIGIN, revoked };
    check = createTokenCheck({ ...deps, keys: remoteKeys(issuer.url).keys });
  });
  const sourcesOf = async (claims: Record<string, unknown>) =>
    tokenSourcesOf(await check(await issuer.signed(claims), 'read'));

  it.each([
    ['a list', { sources: ['memory', 'market'] }, ['memory', 'market']],
    ['an empty list', { sources: [] }, []],
    ['no claim', {}, undefined],
  ])('%s', async (_name, claims, want) => {
    expect(await sourcesOf(claims)).toEqual(want);
    const exchange = { jti: `xt_${'a'.repeat(20)}`, via: 'pat', pat: `tok_${'b'.repeat(20)}` };
    expect(await sourcesOf({ ...exchange, ...claims })).toEqual(want);
  });

  it.each(WRONG.map((sources) => ({ sources })))(
    'a wrong shape opens nothing and is no 401: %j',
    async ({ sources }) => {
      const jti = `tok_${'b'.repeat(20)}`;
      const verified = await check(await issuer.signed({ jti, sources }), 'read');
      expect(tokenSourcesOf(verified)).toEqual([]);
      expect(tokenIdOf(verified)).toBe(jti);
    }
  );

  it('keeps nothing between two calls, in both orders and at once', async () => {
    const asked = [{ sources: ['memory'] }, {}, { sources: 7 }, {}, { sources: ['market'] }];
    const want = [['memory'], undefined, [], undefined, ['market']];
    const inTurn = [];
    for (const claims of asked) inTurn.push(await sourcesOf(claims));
    expect(inTurn).toEqual(want);
    expect(await Promise.all(asked.map(sourcesOf))).toEqual(want);
  });

  it('a session, an OAuth and a dev issuer token give undefined', async () => {
    const jti = `xt_${'a'.repeat(20)}`;
    for (const via of ['session', 'oauth']) expect(await sourcesOf({ jti, via })).toBeUndefined();
    const dev = await check(await issuer.bearer({ scope: 'probe:read' }), 'read');
    expect(dev).not.toBeNull();
    expect(tokenSourcesOf(dev)).toBeUndefined();
  });
});

it('the cli user of the daemon and the caller of a test context give undefined', async () => {
  const guard = guardOf({ AGENTAGE_USER_SUB: 'usr_1' }, { bind: '127.0.0.1', dir: '' });
  const { tokenCheck } = (await guard!(API_MANIFEST, recordedLog().log))!;
  const local = await tokenCheck!(undefined, 'read');
  expect(local?.sub).toBe('usr_1');
  expect(tokenSourcesOf(local)).toBeUndefined();
  expect(tokenSourcesOf(createTestContext().auth.caller({} as never))).toBeUndefined();
});

describe('in the parts of an extension', () => {
  const part = (name: string) =>
    `export const create = (ctx) => globalThis.sourceParts.${name}(ctx);`;
  const seen = (of: Parameters<typeof tokenSourcesOf>[0]) => ({ sources: tokenSourcesOf(of) ?? 0 });
  const api = ({ route }: ApiContext) =>
    route('get', '/seen', { summary: 'Seen' }, ({ caller: who }) => seen(who));
  const mcp = ({ tool }: McpContext) =>
    tool('seen', { description: 'Seen', input: z.object({}) }, (_args, who) => seen(who));

  let server: TestServer;
  let stop: () => Promise<void>;
  beforeEach(async () => {
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    Object.assign(globalThis, { sourceParts: { api, mcp } });
    const agentage = { id: 'one', parts: { api: true, mcp: true } };
    const dir = await tempPackage({
      'package.json': json({ ...HOSTED_MANIFEST, agentage }),
      'dist/api/index.js': part('api'),
      'dist/mcp/index.js': part('mcp'),
    });
    const env = {
      ...{ AGENTAGE_ISSUER: issuer.url, AGENTAGE_AUDIENCE: AUDIENCE },
      AGENTAGE_ORIGIN: ORIGIN,
    };
    const guard = (_pkg: unknown, log: Parameters<typeof partAuth>[2]) =>
      partAuth(env, 'one', log, []);
    const host = await hostWith(dir, { dataDir: '' }, { guard });
    stop = host.stop;
    server = await startOn(host.app);
  });
  afterEach(async () => {
    await Promise.all([stop(), server.close()]);
    vi.restoreAllMocks();
  });

  const ofRoute = async (authorization: string) =>
    JSON.parse(await (await server.fetch('/api/one/seen', { headers: { authorization } })).text())
      .data;
  const ofTool = async (authorization: string) => {
    const params = { name: 'one_seen', arguments: {} };
    const res = await server.fetch('/mcp/one', {
      method: 'POST',
      headers: {
        ...{ authorization, 'content-type': 'application/json' },
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }),
    });
    const line = (await res.text()).split('\n').find((l) => l.includes('"jsonrpc"')) ?? '';
    return JSON.parse(JSON.parse(line.replace(/^data: /, '')).result.content[0].text);
  };

  it('a route and a tool read the sources of the token of this request only', async () => {
    const asked = [{ sources: ['memory'] }, {}, { sources: [] }, { sources: 'memory' }, {}];
    for (const [read, name] of [
      [ofRoute, 'route'],
      [ofTool, 'tool'],
    ] as const) {
      const got = [];
      for (const claims of asked)
        got.push((await read(await issuer.signed({ scope: 'one:read', ...claims }))).sources);
      expect(got, name).toEqual([['memory'], 0, [], [], 0]);
    }
  });
});
