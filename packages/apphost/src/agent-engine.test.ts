import { expect, it, vi } from 'vitest';
import { type RunSpec } from '@agentage/extension/agents';
import { createLog } from '@agentage/extension/internal';
import { hostEngine } from './agent-engine.js';
import { type AgentTools } from './agent-tools.js';

const setup = (name?: string) => {
  const log = createLog({ extension: 'host', part: 'api', version: '1.0.0' });
  const warn = vi.spyOn(log, 'warn').mockImplementation(() => undefined);
  const order: string[] = [];
  const tools: AgentTools = {
    learn: async (id) => void order.push(`learn ${id}`),
    argsOf: (_tool, input) => (order.push('args'), input),
    call: async (tool) => (order.push(`call ${tool}`), 'pong'),
  };
  return { host: hostEngine({ AGENTAGE_AGENT_ENGINE: name }, tools, log), warn, order };
};

it('is undefined with no engine in the environment, and says nothing', () => {
  const { host, warn } = setup();
  expect(host).toBeUndefined();
  expect(warn).not.toHaveBeenCalled();
});

it('is undefined for an unknown engine, with one warning that names the variable', () => {
  const { host, warn } = setup('nope');
  expect(host).toBeUndefined();
  expect(warn).toHaveBeenCalledExactlyOnceWith('no agent engine', {
    reason: expect.stringContaining('AGENTAGE_AGENT_ENGINE is not'),
  });
});

it('reads the tool schemas of the extension before the engine starts', async () => {
  const { host, order } = setup('fake');
  expect(host?.model).toEqual({ provider: 'fake', name: 'fake' });
  const spec = {
    agent: { extension: { id: 'a', version: '1.0.0' } },
    input: { question: 'ping' },
    tools: { kind: 'mcp', url: 'http://127.0.0.1/mcp/a', allow: ['a_one'] },
  } as unknown as RunSpec;
  const run = await host?.engine.start(spec, () => undefined);
  expect(await run?.done).toMatchObject({ status: 'completed', output: 'pong' });
  expect(order).toEqual(['learn a', 'args', 'call a_one']);
});
