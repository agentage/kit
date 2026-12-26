import { afterEach, expect, it } from 'vitest';
import { AGENTS_HEADER, HostDocumentSchema } from '@agentage/extension/internal';
import {
  closeUpstreams,
  cloudEnv,
  docOf,
  type Rows,
  startCloud,
  type Started,
  upstream,
} from './test-support/cloud-start.js';

let host: Started | undefined;
afterEach(async () => {
  await host?.stop();
  host = undefined;
  closeUpstreams();
});

const agentOf = (id: string, name: string, cloud: boolean) => ({
  id: `${id}/${name}`,
  name,
  title: name,
  description: 'Asks',
  tools: [`${id}_echo`],
  model: 'fast',
  writes: false,
  cloud,
  surface: { cli: true, panel: false, tool: false },
  hash: `sha256:${'a'.repeat(64)}`,
});

// As the kit answers: `agents` only when the reader asks. `asks: false` is an answer that always has it.
const serving = async (id: string, agents?: unknown[], asks = true) => {
  const doc = docOf(id, ['api']);
  const up = await upstream(doc);
  up.custom = (req, res) => {
    if (req.url !== '/.well-known/agentage-extension.json') return false;
    const listed = agents && (!asks || req.headers[AGENTS_HEADER]);
    res.end(JSON.stringify(listed ? { ...doc, agents } : doc));
    return true;
  };
  return { id, address: up.address };
};

const documentOf = async (upstreams: Rows['upstreams']) => {
  const extensions = upstreams.map(({ id }) => ({ id, expose: { api: 'public' } }));
  host = await startCloud(await cloudEnv({ extensions, upstreams }));
  const { body } = await host.call('/.well-known/agentage-host.json');
  return HostDocumentSchema.parse(JSON.parse(body));
};

it('lists the agents of each extension that serves them, with their cloud flag', async () => {
  const agents = [agentOf('one', 'ask', true), agentOf('one', 'home', false)];
  const { kind, extensions } = await documentOf([
    await serving('one', agents),
    await serving('plain'),
  ]);
  expect([kind, ...extensions.map(({ state }) => state)]).toEqual(['cloud', 'running', 'running']);
  expect(extensions[0]?.agents).toEqual(agents);
  expect(extensions[1]).not.toHaveProperty('agents');
});

it('drops a key it does not know and refuses an agent of another extension', async () => {
  const agent = agentOf('one', 'ask', true);
  const { extensions } = await documentOf([
    await serving('one', [{ ...agent, prompt: 'secret' }], false),
    await serving('two', [agent], false),
  ]);
  expect(extensions[0]?.agents).toEqual([agent]);
  expect(extensions[1]).toMatchObject({ id: 'two', state: 'down' });
});
