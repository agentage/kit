import { expect, it } from 'vitest';
import { engineSettingOf } from './engine-setting.js';

const URL_ENV = 'AGENTAGE_AGENT_BASE_URL';
const envOf = (engine: string, more = {}) => ({ AGENTAGE_AGENT_ENGINE: engine, ...more });
const OWN = {
  [URL_ENV]: 'https://llm.test/v1',
  AGENTAGE_AGENT_API_KEY: 'sk-1',
  AGENTAGE_AGENT_MODEL: 'm1',
};
const LOCAL = { [URL_ENV]: 'http://localhost:11434/v1', AGENTAGE_AGENT_MODEL: 'm2' };

it.each([
  [{}, { provider: 'copilot', model: undefined }],
  [envOf(''), { provider: 'copilot', model: undefined }],
  [envOf('copilot'), { provider: 'copilot', model: undefined }],
  [envOf('fake-loop'), { provider: 'fake', model: { provider: 'fake', name: 'fake-loop' } }],
  [
    envOf('own-key', OWN),
    {
      provider: 'own-key',
      model: { provider: 'own-key', name: 'm1', baseUrl: OWN[URL_ENV], apiKey: 'sk-1' },
    },
  ],
  [
    envOf('local', { ...LOCAL, AGENTAGE_AGENT_API_KEY: 'sk-1' }),
    { provider: 'local', model: { provider: 'local', name: 'm2', baseUrl: LOCAL[URL_ENV] } },
  ],
])('reads %j', (env, setting) => expect(engineSettingOf(env)).toEqual(setting));

it.each([
  [envOf('constructor'), 'copilot', /^AGENTAGE_AGENT_ENGINE is not copilot, own-key/],
  [envOf('own-key', { ...OWN, AGENTAGE_AGENT_API_KEY: '' }), 'own-key', /^\w+_API_KEY is not set$/],
  [envOf('own-key', { ...OWN, [URL_ENV]: 'sk-1' }), 'own-key', /^\w+_BASE_URL is not an http/],
  [envOf('local'), 'local', /^\w+_BASE_URL is not set; \w+_MODEL is not set$/],
  [envOf('local', { ...LOCAL, [URL_ENV]: 'http://llm.test' }), 'local', /is not on 127\.0\.0\.1/],
])('names the variable and not its value: %j', (env, provider, message) => {
  const { problem, ...rest } = engineSettingOf(env);
  expect(rest).toEqual({ provider });
  expect(problem).toMatch(message);
  expect(problem).not.toMatch(/sk-1|llm\.test/);
});
