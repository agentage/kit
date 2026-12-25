import { expect, it, vi } from 'vitest';
import { type AgentDefinition, type RunSpec } from '@agentage/extension/agents';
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
  const load = vi.fn().mockRejectedValue(new Error('no such file'));
  const env = name === undefined ? {} : { AGENTAGE_AGENT_ENGINE: name };
  return { host: hostEngine({ env, tools, log, load }), warn, order };
};

it('takes copilot with no engine in the environment, and says why no run can start', async () => {
  const { host, warn } = setup();
  expect(host.provider).toBe('copilot');
  expect(host.modelOf({ model: 'fast' } as AgentDefinition).provider).toBe('copilot');
  expect(await host.problem()).toContain('the Copilot SDK does not load: no such file');
  expect(warn).not.toHaveBeenCalled();
});

it('starts no run for an unknown engine, with one warning that names the variable', async () => {
  const { host, warn } = setup('nope');
  const reason = expect.stringContaining('AGENTAGE_AGENT_ENGINE');
  expect(await host.problem()).toEqual(reason);
  expect(warn).toHaveBeenCalledExactlyOnceWith('no agent engine', { reason });
  await expect(host.engine.start({} as RunSpec, () => undefined)).rejects.toThrow(
    'no agent engine'
  );
});

it('reads the tool schemas of the extension before the engine starts', async () => {
  const { host, order } = setup('fake');
  expect(host.modelOf({ model: 'fast' } as AgentDefinition)).toEqual({
    provider: 'fake',
    name: 'fake',
  });
  expect(await host.problem()).toBeUndefined();
  const spec = {
    agent: { extension: { id: 'a', version: '1.0.0' } },
    input: { question: 'ping' },
    tools: { kind: 'mcp', url: 'http://127.0.0.1/mcp/a', allow: ['a_one'] },
  } as unknown as RunSpec;
  const run = await host.engine.start(spec, () => undefined);
  expect(await run.done).toMatchObject({ status: 'completed', output: 'pong' });
  expect(order).toEqual(['learn a', 'args', 'call a_one']);
});
