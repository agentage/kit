import { type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AGENTS_HEADER } from '../discovery/discovery.js';
import { DiscoveryDocumentSchema } from '../discovery/discovery.schema.js';
import { type HostedExtension } from '../host/host-extension.js';
import { serveHost } from '../host/serve-host.js';
import { json, tempDir, tempPackage } from '../test-support/packages.js';
import { runPart } from './run-part.js';

const AGENT = '---\nname: ask\ntitle: A\ndescription: A\ntools: [echo]\ncloud: true\n---\nEcho.\n';
const FILES = {
  'package.json': json({
    name: '@agentage/extension-probe',
    version: '0.2.0',
    engines: { agentage: '^0.2' },
    agentage: { id: 'probe', parts: { api: true, mcp: true, agents: true } },
  }),
  'dist/api/index.js': 'export const create = ({ agents }) => agents.serve({});\n',
  'dist/mcp/index.js': 'export const create = () => undefined;\n',
  'src/agents/ask.agent.md': AGENT,
};
const AUTH = {
  PORT: '0',
  AGENTAGE_ISSUER: 'http://127.0.0.1:9',
  AGENTAGE_AUDIENCE: 'localhost',
  AGENTAGE_ORIGIN: 'http://localhost:4280',
};
const STOP = 'SIGUSR2' as const;
const DOC = '/.well-known/agentage-extension.json';
const serve = { signals: [STOP], exit: () => undefined };

let running: { server: Server; host?: HostedExtension } | undefined;
beforeEach(() => void vi.spyOn(process.stderr, 'write').mockImplementation(() => true));
afterEach(async () => {
  running?.server.close();
  await running?.host?.stop();
  process.removeAllListeners(STOP);
  vi.restoreAllMocks();
});

const read = async (path: string, headers = {}) => {
  const { port } = running!.server.address() as AddressInfo;
  return fetch(`http://127.0.0.1:${port}${path}`, { headers });
};
const agentsOf = async (headers = {}) =>
  DiscoveryDocumentSchema.parse(await (await read(DOC, headers)).json()).agents;

// The entry of the one image, on the address that a container binds: how a cloud host runs an extension.
it('the one image lists its agents for a reader that asks', async () => {
  const [dir, data] = [await tempPackage(FILES), await tempDir('agentage-part-agents-')];
  const env = { ...AUTH, AGENTAGE_EXTENSION_DIR: dir, AGENTAGE_DATA_DIR: data };
  running = await serveHost({ ...env, AGENTAGE_HOST_BIND: 'all' }, serve);
  expect(await agentsOf({ [AGENTS_HEADER]: '1' })).toMatchObject([
    { id: 'probe/ask', cloud: true },
  ]);
  expect(await agentsOf()).toBeUndefined();
  expect((await read('/agent/probe')).status).toBe(401);
});

it('the image of the api part alone serves no agents, so it lists none', async () => {
  const dir = await tempPackage(FILES);
  const env = { ...AUTH, AGENTAGE_RECORD_FILE: `${dir}/no-record.json` };
  running = { server: await runPart({ dir, part: 'api', env, serve }) };
  expect(await agentsOf({ [AGENTS_HEADER]: '1' })).toBeUndefined();
  expect((await read('/agent/probe')).status).toBe(404);
});
