import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { copilotSpec } from '../test-support/copilot-run.js';
import { COPILOT_MODELS, copilotOptionsOf } from './copilot-options.js';

const ENV = { PATH: '/bin', HOME: '/home/u', GH_TOKEN: 'gh', DB_PASSWORD: 'x' };
const SIGN_IN = { provider: 'copilot', name: 'balanced' };
const OWN = { provider: 'own-key', name: 'm1', baseUrl: 'https://llm.test/v1', apiKey: 'sk-1' };
const LOCAL = { provider: 'local', name: 'm2', baseUrl: 'http://localhost:11434/v1' };
const optionsOf = (model: object = SIGN_IN, over = {}) =>
  copilotOptionsOf(copilotSpec({ model, ...over }), ENV);
const mcp = (url: string) => ({ kind: 'mcp', url, allow: ['demo_echo'] });
const noProxy = '127.0.0.1,localhost';
const quiet = { COPILOT_TELEMETRY_DISABLED: 'true', NO_PROXY: noProxy, no_proxy: noProxy };

it.each([SIGN_IN, OWN, LOCAL])('keep the privacy rules: $provider', (model) => {
  const { client, runtime, session } = optionsOf(model);
  expect(client).toMatchObject({ mode: 'empty', observability: { logLevel: 'none' } });
  expect(session.github.telemetryEnabled).toBe(false);
  expect(session.tools.availableTools).toEqual(['mcp:agentage-demo_echo']);
  expect(session.mcp).toEqual({
    disabledServers: ['github-mcp-server'],
    servers: {
      agentage: { type: 'http', url: 'http://127.0.0.1:4243/mcp/demo', tools: ['demo_echo'] },
    },
  });
  expect(session.systemMessage).toEqual({ mode: 'replace', content: 'Echo.' });
  const args = ['--no-remote', '--no-remote-export'];
  expect(runtime).toMatchObject({ baseDirectory: '/work', args, env: quiet });
  expect(runtime.env).not.toHaveProperty('DB_PASSWORD');
});

it('copilot: the sign-in of the user, and a tier is a model name', () => {
  const { client, runtime, session } = optionsOf();
  expect(client.github.useLoggedInUser).toBe(true);
  expect(runtime.env).toMatchObject({ HOME: '/home/u', GH_TOKEN: 'gh' });
  expect(session).not.toHaveProperty('inference');
  expect(session.model).toBe(COPILOT_MODELS.balanced);
  for (const name of ['other', 'constructor'])
    expect(optionsOf({ ...SIGN_IN, name }).session.model).toBe(name);
});

it.each([OWN, LOCAL])('$provider: only its own endpoint, no sign-in', (model) => {
  const { client, runtime, session } = optionsOf(model);
  const { provider, name, ...endpoint } = model;
  expect(client.github.useLoggedInUser).toBe(false);
  expect(runtime.env).toEqual({ PATH: '/bin', HOME: '/work', USERPROFILE: '/work', ...quiet });
  const providers = [{ name: provider, type: 'openai', ...endpoint }];
  const inference = { defaultProvider: provider, providers };
  expect(session).toMatchObject({ model: name, inference, github: { capi: { enabled: false } } });
});

it.each([
  [{ tools: mcp('https://mcp.test/mcp') }, /MCP url/],
  [{ tools: mcp('http://127.0.0.1@mcp.test/') }, /MCP url/],
  [{ tools: { kind: 'handlers', tools: [] } }, /kind mcp/],
  [{ model: { ...OWN, apiKey: '' } }, /needs an apiKey/],
  [{ model: { ...OWN, baseUrl: '' } }, /needs a baseUrl/],
  [{ model: { ...LOCAL, baseUrl: 'http://10.0.0.5/v1' } }, /a local model/],
  [{ model: { ...LOCAL, provider: 'host' } }, /no model provider host/],
])('refuse %o', (over, message) => expect(() => optionsOf(SIGN_IN, over)).toThrow(message));

it.each([
  ['mcp', 'agentage', 'agentage-demo_echo', 'approve-once'],
  ['mcp', 'agentage', 'agentage-demo_drop', 'reject'],
  ['mcp', 'other', 'agentage-demo_echo', 'reject'],
  ['shell', undefined, undefined, 'reject'],
])('a permission %s %s %s: %s', (kind, serverName, toolName, decision) => {
  const { permissions } = optionsOf().session;
  expect(permissions.onRequest({ kind, serverName, toolName })).toEqual({ kind: decision });
});

it('no source of the engine turns on the session sync', () => {
  const files = readdirSync(import.meta.dirname).filter((file) => !file.endsWith('.test.ts'));
  expect(files).toContain('copilot-engine.ts');
  for (const file of files)
    expect(readFileSync(`${import.meta.dirname}/${file}`, 'utf8')).not.toMatch(/remote\W*enable/);
});
