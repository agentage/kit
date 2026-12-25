import { describe, expect, it, vi } from 'vitest';
import { cloudLog } from '../cloud-host.js';
import { gatewayCalls } from './gateway-calls.js';
import { type PartFailureKind } from './part-answer.js';
import { type PartClient } from './part-client.js';
import { createKeptAnswers, createSourceLists } from './source-lists.js';

const TOOLS = [{ name: 'alpha_a' }, { name: 'beta_x' }];

const callsWith = (
  kind: PartFailureKind,
  sources = ['alpha'],
  listTools: PartClient['listTools'] = async () => ({ ok: true, value: TOOLS })
) => {
  const callTool = vi.fn<PartClient['callTool']>(async () => ({ ok: false, kind }));
  const lines: string[] = [];
  const deps = {
    sources,
    targetOf: (id: string) => ({ id, url: 'http://part' }),
    lists: createSourceLists(),
    texts: createKeptAnswers<string>(),
    client: { listTools, callTool, instructionsOf: async () => ({ ok: true as const, value: '' }) },
    log: cloudLog('0.0.0', (line) => lines.push(line)),
  };
  const calls = gatewayCalls(deps, { key: 'k', sub: () => 'u1', tokenOf: async () => 'tok' });
  return { calls, callTool, lines };
};
const REQUEST = new Request('http://host/mcp');

describe('the callbacks of the merged endpoint', () => {
  it.each<[PartFailureKind, string]>([
    ['timeout', 'No answer in 120 s. The call can still take effect.'],
    ['too_large', 'The call ran, but its answer is too large. Ask for less.'],
  ])('sends a call once and says what is known after %s', async (kind, text) => {
    const { calls, callTool } = callsWith(kind);
    const { signal } = new AbortController();
    const result = await calls.call(REQUEST, 'alpha_a', {}, signal);
    expect(result).toEqual({ isError: true, content: [{ type: 'text', text }] });
    expect(callTool).toHaveBeenCalledTimes(1);
  });

  it('sends a call with no read of the list, so a slow or failed list does not stop it', async () => {
    const listTools = vi.fn<PartClient['listTools']>(() => new Promise(() => undefined));
    const { calls, callTool } = callsWith('timeout', ['alpha'], listTools);
    await calls.call(REQUEST, 'alpha_a', {}, new AbortController().signal);
    expect(callTool).toHaveBeenCalledTimes(1);
    expect(listTools).not.toHaveBeenCalled();
  });

  it('orders the sources by id and keeps the tool order of each one', async () => {
    const listTools: PartClient['listTools'] = async ({ id }) => ({
      ok: true,
      value: [{ name: `${id}_z` }, { name: `${id}_a` }],
    });
    const { calls } = callsWith('timeout', ['beta', 'alpha-2', 'alpha'], listTools);
    const names = (await calls.list(REQUEST)).map(({ name }) => name);
    const expected = ['alpha_z', 'alpha_a', 'alpha-2_z', 'alpha-2_a', 'beta_z', 'beta_a'];
    expect(names).toEqual(expected);
  });

  it('leaves out a tool with a foreign name and logs it once per read', async () => {
    const { calls, lines } = callsWith('timeout');
    expect(await calls.list(REQUEST)).toEqual([{ name: 'alpha_a' }]);
    await calls.list(REQUEST);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toMatchObject({
      msg: 'mcp tools left out',
      fields: { extension: 'alpha', count: 1, reason: 'foreign_name', tool: 'beta_x' },
    });
  });
});
