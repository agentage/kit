import { createServer, type RequestListener, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { partTargetAt } from '../mcp-client/part-client.js';
import { asks, LIMITS, remote, run, says, TOKEN } from '../test-support/remote-run.js';

const servers: Server[] = [];
afterEach(() => servers.splice(0).forEach((s) => (s.closeAllConnections(), s.close())));

// Lists alpha_a and alpha_b; `onCall` answers each tools/call.
const fake = async (onCall: RequestListener, list: object = {}) => {
  const calls: { authorization: string | undefined; body: string }[] = [];
  const server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += String(chunk);
    const tools = [{ name: 'alpha_a' }, { name: 'alpha_b' }, { noName: 1 }];
    if (body.includes('"tools/list"'))
      return void sends(200, { result: { tools }, ...list })(req, res);
    calls.push({ authorization: req.headers.authorization, body });
    onCall(req, res);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return { calls, target: partTargetAt('alpha', `http://127.0.0.1:${port}`) };
};

const sends =
  (status: number, rest: object, headers: Record<string, string> = {}): RequestListener =>
  (_req, res) => {
    res.writeHead(status, { 'content-type': 'application/json', ...headers });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, ...rest }));
  };

const scoped = { 'www-authenticate': 'Bearer error="insufficient_scope", scope="alpha:admin"' };
const text = (value: string) => [{ type: 'text', text: value }];

describe('tools over a fake endpoint', () => {
  it('refuses a listed tool that the agent may not use, and sends nothing', async () => {
    const { calls, target } = await fake(sends(200, { result: { content: text('ran') } }));
    const tools = await remote({ target, allow: ['alpha_a'] });
    expect(tools.tools.map(({ name }) => name)).toEqual(['alpha_a']);
    const { handle, sent } = await run(['a'], tools, [asks(['alpha_b', {}]), says('ok')]);
    expect(await handle.done).toMatchObject({ usage: { toolCalls: 1, toolErrors: 1 } });
    expect(sent()[1].messages.at(-1).content).toContain('there is no tool with this name');
    expect(calls).toEqual([]);
  });

  it.each<[string, RequestListener, string]>([
    ['401', sends(401, {}), 'Invalid token'],
    ['403', sends(403, {}, scoped), 'Needs alpha:admin'],
    ['503', sends(503, {}), 'the service gave no valid answer'],
    ['a cut connection', (_req, res) => void res.destroy(), 'the service cannot be reached'],
    ['no answer', () => undefined, 'no answer in time, the call can still take effect'],
    [
      'a large answer',
      sends(200, { result: { x: 'x'.repeat(10_000) } }),
      'the answer is too large',
    ],
    ['a bad result', sends(200, { result: { content: 1 } }), 'the service gave no valid answer'],
    ['isError', sends(200, { result: { isError: true, content: text('no') } }), 'no'],
    ['isError with no text', sends(200, { result: { isError: true } }), 'the tool failed'],
    ['an error that quotes the token', sends(200, { error: { code: 1, message: TOKEN } }), '***'],
    [
      'a tool that quotes it',
      sends(200, { result: { isError: true, content: text(TOKEN) } }),
      '***',
    ],
  ])('a call fails with fixed words: %s', async (_name, onCall, message) => {
    const { calls, target } = await fake(onCall);
    const limits = { ...LIMITS, callMs: 200 };
    const { tools } = await remote({ target, allow: ['alpha_a'], limits });
    await expect(tools[0]?.call({ q: 1 })).rejects.toThrow(new Error(message));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.authorization).toBe(`Bearer ${TOKEN}`);
  });

  it('does not start when the list fails, and hides a quoted token', async () => {
    const { target } = await fake(sends(200, {}), {
      result: undefined,
      error: { code: 1, message: TOKEN },
    });
    await expect(remote({ target, allow: ['alpha_a'] })).rejects.toMatchObject({
      status: 503,
      message: 'the tools of alpha cannot be listed: ***',
    });
  });

  it.each<[string, number, string]>([
    ['a cancel', 60, 'cancelled'],
    ['the time limit of the run', 0.3, 'expired'],
  ])('%s closes the request of an open call', async (_name, seconds, status) => {
    const closed = vi.fn();
    const { calls, target } = await fake((_req, res) => void res.on('close', closed));
    const ended = new AbortController();
    const limits = { ...LIMITS, callMs: 60_000 };
    const tools = await remote({ target, allow: ['alpha_a'], signal: ended.signal, limits });
    const { handle } = await run(['a'], tools, [asks(['alpha_a', {}])], seconds);
    void handle.done.then(() => ended.abort());
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    expect(closed).not.toHaveBeenCalled();
    if (status === 'cancelled') await handle.cancel();
    expect(await handle.done).toMatchObject({ status });
    await vi.waitFor(() => expect(closed).toHaveBeenCalledOnce());
    await expect(tools.tools[0]?.call({})).rejects.toThrow('the run has ended');
  });
});
