import { writeFile } from 'node:fs/promises';
import { type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type Database } from '../shared/shared.types.js';
import { HOSTED_MANIFEST, hostedPackage } from '../test-support/hosted-fixture.js';
import { rawRequest } from '../test-support/http.js';
import { tempDir } from '../test-support/packages.js';
import { childEnv } from './child-env.js';
import { hostExtension, type HostedExtension } from './host-extension.js';
import { serveHost, type ServedHost } from './serve-host.js';

const MANIFEST = {
  ...HOSTED_MANIFEST,
  agentage: {
    ...HOSTED_MANIFEST.agentage,
    parts: { api: true },
    settings: {
      level: { type: 'integer', default: 1 },
      'shared.nick': { type: 'string', default: 'friend' },
    },
    secrets: ['api-token', 'shared.gh-token'],
    databases: { state: {} },
    uses: { settings: ['memory.url'], secrets: ['memory.token'] },
  },
};

// Each read answers its value or the error code, so one request shows them all.
const API = `export const create = (ctx) => async (req, res, next) => {
  if (req.path !== '/shared') return next();
  const read = (fn) => { try { return fn(); } catch (err) { return err.code; } };
  res.json({ success: true, data: {
    settings: ctx.settings,
    nick: read(() => ctx.setting('shared.nick')),
    url: read(() => ctx.setting('memory.url')),
    gh: read(() => ctx.secret('shared.gh-token')),
    token: read(() => ctx.secret('memory.token')),
    db: read(() => ctx.db('state').mode),
  } });
};
`;

const SPEC = { id: 'hosted', dataDir: '', settings: { level: 2 }, secrets: {}, origin: '' };

const served: ServedHost[] = [];
const hosted: HostedExtension[] = [];
beforeEach(() => void vi.spyOn(process.stderr, 'write').mockImplementation(() => true));
afterEach(async () => {
  for (const s of served.splice(0)) {
    s.server.close();
    await s.host.stop();
  }
  await Promise.all(hosted.splice(0).map((h) => h.stop()));
  vi.restoreAllMocks();
});

const read = async (port: number) => {
  const { body } = await rawRequest(port, { host: `127.0.0.1:${port}` }, '/api/hosted/shared');
  return (JSON.parse(body) as { data: Record<string, unknown> }).data;
};

describe('the child contract: AGENTAGE_SHARED_SETTINGS and <owner>.<name> secret files', () => {
  it('reads qualified values and files; ctx.db() without a provider is UNAVAILABLE', async () => {
    const dir = await hostedPackage(MANIFEST, API);
    const secrets = await tempDir('agentage-shared-secrets-');
    await writeFile(join(secrets, 'api-token'), 't');
    await writeFile(join(secrets, 'shared.gh-token'), 'g\n');
    await writeFile(join(secrets, 'memory.token'), 'm');
    const sharedSettings = { 'shared.nick': 'vova', 'memory.url': 'http://m', 'other.x': 1 };
    const env = childEnv({ ...SPEC, dir, sharedSettings }, secrets);
    expect(env['AGENTAGE_SHARED_SETTINGS']).toBe(JSON.stringify(sharedSettings));
    const s = await serveHost(env, { exit: vi.fn(), ready: vi.fn(), signals: [] });
    served.push(s);
    expect(await read((s.server.address() as AddressInfo).port)).toEqual({
      settings: { level: 2 },
      nick: 'vova',
      url: 'http://m',
      gh: 'g',
      token: 'm',
      db: 'UNAVAILABLE',
    });
  });

  it('starts with no shared values at all: defaults, NO_VALUE, never a stop', async () => {
    const dir = await hostedPackage(MANIFEST, API);
    const secrets = await tempDir('agentage-shared-secrets-');
    await writeFile(join(secrets, 'api-token'), 't');
    const env = childEnv({ ...SPEC, dir }, secrets);
    expect(env).not.toHaveProperty('AGENTAGE_SHARED_SETTINGS');
    const databases = () => ({ mode: 'own' }) as Database;
    const s = await serveHost(env, { exit: vi.fn(), ready: vi.fn(), signals: [], databases });
    served.push(s);
    expect(await read((s.server.address() as AddressInfo).port)).toMatchObject({
      nick: 'friend',
      url: 'NO_VALUE',
      gh: 'NO_VALUE',
      db: 'own',
    });
  });

  it('stops on a shared value that does not fit the own declaration', async () => {
    const dir = await hostedPackage(MANIFEST, API);
    const opts = {
      dataDir: '',
      secrets: { 'api-token': 't' },
      shared: { settings: { 'shared.nick': 3 } },
    };
    await expect(hostExtension(dir, opts)).rejects.toThrow('setting shared.nick: 3 does not fit');
  });
});
