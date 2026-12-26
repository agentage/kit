import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { type TokenCheck } from '../auth/token-check.js';
import { fail } from '../envelope/envelope.js';
import { createLog } from '../log/log.js';
import { boundTools } from '../mcp/bound-tools.js';
import { createMcpApp } from '../mcp/mcp-app.js';
import { createToolRegistry, toolResult } from '../mcp/tools.js';
import { partTargetAt } from '../mcp-client/part-client.js';
import { API_MANIFEST } from '../test-support/packages.js';
import { asks, remote, run, says, TOKEN } from '../test-support/remote-run.js';
import { startOn, type TestServer } from '../testing/test-server.js';
import { type RunEvent } from './run-event.schema.js';

let server: TestServer | undefined;
afterEach(async () => {
  await server?.close();
  server = undefined;
});

const part = async () => {
  const { tool, tools } = createToolRegistry();
  const input = z.object({ msg: z.string() });
  tool('echo', { description: 'Echo', input, output: input }, ({ msg }) => ({ msg }));
  tool('text', { description: 'Text', input }, ({ msg }) =>
    toolResult([
      { type: 'text', text: msg },
      { type: 'text', text: 'two' },
    ])
  );
  tool(
    'empty',
    { description: 'Empty', input: z.object({}), output: z.object({ n: z.number() }) },
    () => toolResult('', { structured: { n: 1 } })
  );
  tool('busy', { description: 'Fails', input: z.object({}), output: input }, () => {
    throw fail('CONFLICT', 'not now');
  });
  tool('crash', { description: 'Throws', input: z.object({}) }, () => {
    throw new Error('private');
  });
  tool('wipe', { description: 'Wipe', input: z.object({}), scope: 'admin' }, () => ({}));
  const token = { good: true };
  const tokenCheck: TokenCheck = async (authorization, access) => {
    if (!token.good || authorization !== `Bearer ${TOKEN}`)
      throw fail('UNAUTHORIZED', 'Invalid token');
    if (access === 'admin') throw fail('FORBIDDEN', 'Needs alpha:admin');
    return { sub: 'usr_1', scopes: ['alpha:read'] };
  };
  const rows: string[] = [];
  const log = createLog({ extension: 'alpha', part: 'mcp' }, (line) => rows.push(String(line)));
  const pkg = { ...API_MANIFEST, agentage: { id: 'alpha', parts: { mcp: true } } };
  const build = { commit: '0'.repeat(40), buildTime: '2026-11-05T10:00:00Z' };
  const paths = ['/mcp/alpha'];
  server = await startOn(
    createMcpApp({ pkg, build, log, tools, listing: 'token', paths, tokenCheck })
  );
  const own = { id: 'alpha', tools, log, tokenCheck };
  return { target: partTargetAt('alpha', server.url), own, rows, token };
};

describe('tools over the real MCP endpoint of a part on another port', () => {
  const NAMES = ['echo', 'text', 'empty', 'busy', 'crash'];
  const allow = NAMES.map((name) => `alpha_${name}`);
  const script = () => [
    asks(
      ['alpha_echo', { msg: 'é' }],
      ['alpha_text', { msg: 'one' }],
      ['alpha_empty', {}],
      ['alpha_busy', {}],
      ['alpha_crash', {}],
      ['alpha_echo', {}],
      ['alpha_wipe', {}]
    ),
    says('done'),
  ];
  const comparable = (events: RunEvent[]) =>
    events.map(({ at: _at, ...event }) => ({ ...event, ms: 0, run: '' }));

  it('gives the run the events, the record and the messages of tools in the process', async () => {
    const { target, own, rows } = await part();
    const far = await run(NAMES, await remote({ target, allow }), script());
    const farResult = await far.handle.done;
    const tools = boundTools(own, allow, `Bearer ${TOKEN}`);
    const near = await run(NAMES, { kind: 'handlers', tools }, script());
    expect(farResult).toEqual(await near.handle.done);
    expect(farResult).toMatchObject({ output: 'done', usage: { toolCalls: 7, toolErrors: 4 } });
    expect(comparable(far.events)).toEqual(comparable(near.events));
    expect(far.sent()[1].messages).toEqual(near.sent()[1].messages);
    expect(
      far
        .sent()[1]
        .messages.slice(3)
        .map((m: { content: string }) => m.content)
    ).toEqual([
      '{"msg":"é"}',
      'one\ntwo',
      '{"n":1}',
      'The tool failed: not now',
      'The tool failed: Internal error',
      'The tool failed: Invalid arguments: msg',
      'The tool failed: there is no tool with this name',
    ]);
    expect(far.sent()[0].tools[0].function).toMatchObject({
      name: 'alpha_echo',
      description: 'Echo',
      parameters: { required: ['msg'] },
    });
    const kept = JSON.stringify([far.events, await far.record(), far.sent(), rows]);
    expect(kept).not.toContain(TOKEN);
  });

  it('a token that ends in the run fails the call as in the process', async () => {
    const { target, own, token } = await part();
    const [far] = (await remote({ target, allow: ['alpha_echo'] })).tools;
    const [near] = boundTools(own, ['alpha_echo'], `Bearer ${TOKEN}`);
    token.good = false;
    for (const tool of [far, near])
      await expect(tool?.call({ msg: 'a' })).rejects.toThrow('Invalid token');
  });

  it('does not start with a tool the endpoint does not list, or a refused token', async () => {
    const { target } = await part();
    await expect(remote({ target, allow: ['alpha_echo', 'alpha_gone'] })).rejects.toMatchObject({
      code: 'AGENT_REFUSED',
      message: 'alpha lists no tool alpha_gone for this caller',
    });
    // Off the list of a caller with no admin scope.
    await expect(remote({ target, allow: ['alpha_wipe'] })).rejects.toThrow('lists no tool');
    await expect(remote({ target, allow, token: 'bad-token' })).rejects.toMatchObject({
      status: 401,
      message: 'Invalid token',
    });
  });
});
