import { describe, expect, it, vi } from 'vitest';
import { cloudLog } from '../cloud-host.js';
import { gatewayCalls } from './gateway-calls.js';
import { type PartFailureKind } from './part-answer.js';
import { type PartClient } from './part-client.js';
import { createSourceLists } from './source-lists.js';

const callsWith = (kind: PartFailureKind) => {
  const callTool = vi.fn<PartClient['callTool']>(async () => ({ ok: false, kind }));
  const tools = [{ name: 'alpha_a' }, { name: 'beta_x' }];
  const listTools = vi.fn<PartClient['listTools']>(async () => ({ ok: true, value: tools }));
  const lines: string[] = [];
  const deps = {
    sources: ['alpha'],
    targetOf: (id: string) => ({ id, url: 'http://part' }),
    lists: createSourceLists(),
    client: { listTools, callTool },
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
