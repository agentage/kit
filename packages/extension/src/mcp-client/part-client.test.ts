import {
  createServer,
  type IncomingHttpHeaders,
  type RequestListener,
  type Server,
} from 'node:http';
import { type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { fail } from '../envelope/envelope.js';
import { KIT_VERSION } from '../tool/kit-version.js';
import { createLog } from '../log/log.js';
import { createMcpApp } from '../mcp/mcp-app.js';
import { createToolRegistry } from '../mcp/tools.js';
import { API_MANIFEST } from '../test-support/packages.js';
import { startOn, type TestServer } from '../testing/test-server.js';
import { PART_CLIENT_LIMITS } from './client-limits.js';
import { createPartClient, partTargetAt } from './part-client.js';

const AGCID = 'b1dd0194c682e07410904b0e4e9e811e';
const RESULT = { content: [{ type: 'later_kind', extra: 1 }], structuredContent: { n: 1 }, x: 'y' };
const answer = (rest: object) => JSON.stringify({ jsonrpc: '2.0', id: 1, ...rest });

let part: TestServer | undefined;
const servers: Server[] = [];
afterEach(async () => {
  await part?.close();
  part = undefined;
  servers.splice(0).forEach((s) => (s.closeAllConnections(), s.close()));
});

const fake = async (listener: RequestListener) => {
  const seen: { url: string; headers: IncomingHttpHeaders; body: string }[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += String(chunk);
    seen.push({ url: req.url ?? '', headers: req.headers, body });
    listener(req, res);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { seen, target: partTargetAt('alpha', `http://127.0.0.1:${port}`) };
};

const sends =
  (status: number, type: string, body: string): RequestListener =>
  (_req, res) =>
    void res.writeHead(status, { 'content-type': type }).end(body);

const client = createPartClient();
const call = (target: { id: string; url: string }, signal?: AbortSignal) =>
  client.callTool(target, 'tok', 'alpha_a', { q: 1 }, signal);

describe('the client against the real part of the kit', () => {
  const start = async () => {
    const { tool, tools } = createToolRegistry();
    const input = z.object({ msg: z.string() });
    tool('echo', { description: 'Echo', input, output: input }, ({ msg }) => ({ msg }));
    tool('broken', { description: 'Fails', input: z.object({}) }, () => {
      throw fail('CONFLICT', 'not now');
    });
    part = await startOn(
      createMcpApp({
        pkg: { ...API_MANIFEST, agentage: { id: 'alpha', parts: { mcp: true } } },
        build: { commit: '0'.repeat(40), buildTime: '2026-11-05T10:00:00Z' },
        log: createLog({ extension: 'alpha', part: 'mcp' }, () => undefined),
        tools,
        listing: 'token',
        instructions: 'Use alpha.',
        paths: ['/mcp/alpha'],
        tokenCheck: async (authorization) => {
          if (authorization === 'Bearer good') return { sub: 'usr_1', scopes: ['alpha:read'] };
          throw fail('UNAUTHORIZED', 'Invalid token');
        },
      })
    );
    return partTargetAt('alpha', part.url);
  };

  it('lists the tools with no initialize first', async () => {
    const listed = await client.listTools(await start(), 'good');
    const tools = (listed.ok ? listed.value : []) as { name: string; inputSchema: unknown }[];
    expect(tools.map((t) => t.name)).toEqual(['alpha_echo', 'alpha_broken']);
    expect(tools[0]?.inputSchema).toMatchObject({ required: ['msg'] });
  });

  it('reads the instructions; a part with none gives an empty text', async () => {
    expect(await client.instructionsOf(await start(), 'good')).toEqual({
      ok: true,
      value: 'Use alpha.',
    });
    const none = await fake(sends(200, 'application/json', answer({ result: { x: 1 } })));
    expect(await client.instructionsOf(none.target, 'tok')).toEqual({ ok: true, value: '' });
  });

  it('gives the result of a call, also a failed one', async () => {
    const target = await start();
    expect(await client.callTool(target, 'good', 'alpha_echo', { msg: 'é' })).toEqual({
      ok: true,
      value: { content: [{ type: 'text', text: '{"msg":"é"}' }], structuredContent: { msg: 'é' } },
    });
    expect(await client.callTool(target, 'good', 'alpha_broken', {})).toEqual({
      ok: true,
      value: { isError: true, content: [{ type: 'text', text: 'not now' }] },
    });
  });

  it('names a refused token and passes a JSON-RPC error', async () => {
    const target = await start();
    const refused = { ok: false, kind: 'refused' };
    expect(await client.listTools(target, 'bad')).toEqual(refused);
    expect(await client.callTool(target, 'good', 'alpha_none', {})).toMatchObject({
      ok: false,
      kind: 'rpc_error',
      error: { code: -32602, message: expect.stringContaining('alpha_none') },
    });
  });
});

describe('the client against a fake part', () => {
  it('sends its own headers only and passes unknown fields', async () => {
    const { seen, target } = await fake(sends(200, 'application/json', answer({ result: RESULT })));
    const own = createPartClient({ agcid: AGCID });
    const got = await own.callTool(target, 'tok', 'alpha_a', { q: 1 });
    expect(got).toEqual({ ok: true, value: RESULT });
    const [{ url, headers, body }] = seen as [(typeof seen)[0]];
    expect(url).toBe('/mcp/alpha');
    expect(headers).toEqual({
      host: new URL(target.url).host,
      connection: 'close',
      authorization: 'Bearer tok',
      accept: 'application/json, text/event-stream',
      'accept-encoding': 'identity',
      'content-type': 'application/json',
      'content-length': String(body.length),
      'mcp-protocol-version': '2025-11-25',
      agcid: AGCID,
    });
    const params = { name: 'alpha_a', arguments: { q: 1 } };
    expect(JSON.parse(body)).toEqual({ jsonrpc: '2.0', id: 1, method: 'tools/call', params });
  });

  it.each([
    ['its own version', { version: '9.9.9' }, '9.9.9'],
    ['the kit version when unset', {}, KIT_VERSION],
  ])('names the program in initialize: %s', async (_name, options, version) => {
    const { seen, target } = await fake(sends(200, 'application/json', answer({ result: {} })));
    await createPartClient(options).instructionsOf(target, 'tok');
    const { params } = JSON.parse(seen[0]?.body ?? '') as { params: { clientInfo: unknown } };
    expect(params.clientInfo).toEqual({ name: 'agentage', version });
  });

  it.each([
    ['401', sends(401, 'application/json', '{}'), { kind: 'refused' }],
    ['403', sends(403, 'text/plain', 'no'), { kind: 'refused' }],
    ['421', sends(421, 'text/plain', ''), { kind: 'bad_answer' }],
    ['503', sends(503, 'application/json', '{}'), { kind: 'bad_answer' }],
    ['cut JSON', sends(200, 'application/json', '{"id":1'), { kind: 'bad_answer' }],
    ['other id', sends(200, 'application/json', '{"id":2,"result":{}}'), { kind: 'bad_answer' }],
    ['no answer event', sends(200, 'text/event-stream', ': hi\n\n'), { kind: 'bad_answer' }],
    [
      'a cut connection',
      ((_req, res) => res.destroy()) as RequestListener,
      { kind: 'unreachable' },
    ],
    [
      'an error with status 400',
      sends(400, 'application/json', answer({ error: { code: -32000, message: 'm', data: 7 } })),
      { kind: 'rpc_error', error: { code: -32000, message: 'm', data: 7 } },
    ],
  ])('sends once and names the failure: %s', async (_name, listener, failure) => {
    const { seen, target } = await fake(listener);
    expect(await call(target)).toMatchObject({ ok: false, ...failure });
    expect(seen).toHaveLength(1);
  });

  it.each([302, 307, 308])('refuses the redirect %i', async (status) => {
    const other = await fake(sends(200, 'application/json', answer({ result: RESULT })));
    const { seen, target } = await fake((_req, res) => {
      res.writeHead(status, { location: other.target.url, 'content-type': 'application/json' });
      res.end(answer({ result: RESULT }));
    });
    expect(await call(target)).toEqual({ ok: false, kind: 'bad_answer' });
    expect([seen.length, other.seen.length]).toEqual([1, 0]);
  });

  it('reads an event stream in small pieces and closes one that stays open', async () => {
    const result = { content: [{ type: 'text', text: 'a\u2028é' }] };
    const [head = '', tail = ''] = answer({ result }).split(/(?<="2\.0",)/);
    const note = JSON.stringify({ jsonrpc: '2.0', method: 'notifications/message' });
    const ask = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'ping' });
    const events = ['id: 0', 'data:', '', `data: ${note}`, '', `data: ${ask}`, ''];
    const text = [...events, `data: ${head}`, `data: ${tail}`, '', ''].join('\r\n');
    let closed: () => void = () => undefined;
    const gone = new Promise<void>((resolve) => (closed = resolve));
    const { target } = await fake(async (_req, res) => {
      res.on('close', closed).writeHead(200, { 'content-type': 'text/event-stream' });
      for (const byte of Buffer.from(text)) {
        res.write(Buffer.from([byte]));
        await new Promise(setImmediate);
      }
    });
    expect(await call(target)).toEqual({ ok: true, value: result });
    await gone;
  });

  it('refuses an answer over the limit', async () => {
    const text = 'x'.repeat(PART_CLIENT_LIMITS.answerBytes);
    const { target } = await fake(sends(200, 'application/json', answer({ result: { text } })));
    expect(await call(target)).toEqual({ ok: false, kind: 'too_large' });
  });

  it('refuses a list that is no array', async () => {
    const { target } = await fake(sends(200, 'application/json', answer({ result: RESULT })));
    expect(await client.listTools(target, 'tok')).toMatchObject({ kind: 'bad_answer' });
  });

  it.each([
    ['before the headers', false],
    ['in the middle of the body', true],
  ])('stops at the time limit and at the signal %s', async (_name, started) => {
    const { seen, target } = await fake((_req, res) => {
      if (started) res.writeHead(200, { 'content-type': 'text/event-stream' }).write(': hi\n\n');
    });
    const limits = { ...PART_CLIENT_LIMITS, callMs: 100 };
    const short = createPartClient({ limits });
    const late = await short.callTool(target, 'tok', 'alpha_a', {});
    expect(late).toEqual({ ok: false, kind: 'timeout' });
    expect(await call(target, AbortSignal.timeout(100))).toEqual({ ok: false, kind: 'aborted' });
    expect(seen).toHaveLength(2);
  });

  it('sends nothing for a signal that aborted before, and never throws', async () => {
    const { seen, target } = await fake(sends(200, 'application/json', answer({ result: RESULT })));
    expect(await call(target, AbortSignal.abort())).toEqual({ ok: false, kind: 'aborted' });
    const failed = { ok: false, kind: 'unreachable' };
    expect(await call({ id: 'alpha', url: 'no address' })).toEqual(failed);
    expect(await client.listTools(target, 'line\nbreak')).toEqual(failed);
    expect(seen).toHaveLength(0);
  });
});
