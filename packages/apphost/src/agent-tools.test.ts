import { afterEach, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { createAgentTools } from './agent-tools.js';

let server: Server | undefined;
afterEach(() => void server?.close());

const text = { type: 'string' };
const TOOLS = [
  { name: 'a_one', inputSchema: { properties: { msg: text, n: {} }, required: ['msg'] } },
  { name: 'a_two', inputSchema: { properties: { x: text, y: text }, required: ['x', 'y'] } },
];
const RESULTS: Record<string, object> = {
  a_one: { result: { content: [{ type: 'text', text: 'pong' }] } },
  a_two: { result: { isError: true, content: [{ type: 'text', text: 'it broke' }] } },
  a_bad: { error: { code: -32602, message: 'no such tool' } },
};

const toolsAt = async () => {
  server = createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += String(chunk);
    const { method, params } = JSON.parse(body) as { method: string; params: { name: string } };
    const answer = method === 'tools/list' ? { result: { tools: TOOLS } } : RESULTS[params.name];
    res.writeHead(req.url === '/mcp/a' ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, ...answer }));
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return createAgentTools({ origin: () => `http://127.0.0.1:${port}`, hostToken: 't' });
};

it('gives the text of a call and rejects with the reason of a failed one', async () => {
  const tools = await toolsAt();
  expect(await tools.call('a_one', { msg: 'x' })).toBe('pong');
  await expect(tools.call('a_two', {})).rejects.toThrow('it broke');
  await expect(tools.call('a_bad', {})).rejects.toThrow('no such tool');
  await expect(tools.call('b_one', {})).rejects.toThrow('b_one gave no answer');
});

it('maps the question only to a sole required string', async () => {
  const tools = await toolsAt();
  const input = { question: 'ping' };
  expect(tools.argsOf('a_one', input)).toBe(input);
  await tools.learn('a');
  expect(tools.argsOf('a_one', input)).toEqual({ msg: 'ping' });
  expect(tools.argsOf('a_two', input)).toBe(input);
  expect(tools.argsOf('a_one', { other: 1 })).toEqual({ other: 1 });
});
