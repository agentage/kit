import { type RunSpec } from '@agentage/extension/agents';
import { type LoadSdk } from '../agent/copilot-sdk.js';

export const copilotSpec = (over: object = {}): RunSpec => {
  const spec: object = {
    agent: {
      ...{ name: 'ask', tools: ['echo'], writes: 'none', prompt: 'Echo.', hash: 'h' },
      extension: { id: 'demo', version: '1.0.0' },
    },
    input: { question: 'Say ping' },
    tools: { kind: 'mcp', url: 'http://127.0.0.1:4243/mcp/demo', allow: ['demo_echo'] },
    model: { provider: 'copilot', name: 'balanced' },
    limits: { turns: 3, seconds: 60, credits: 5 },
    workDir: '/work',
    ...over,
  };
  return spec as RunSpec;
};

export const missingSdk: LoadSdk = () => {
  const err = new Error("Cannot find package '@microsoft/copilot-sdk' imported from x");
  return Promise.reject(Object.assign(err, { code: 'ERR_MODULE_NOT_FOUND' }));
};
