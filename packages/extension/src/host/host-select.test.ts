import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startOn } from '../testing/test-server.js';
import { allPartsPackage } from '../test-support/hosted-fixture.js';
import { tempDir } from '../test-support/packages.js';
import { hostExtension, type HostedExtension } from './host-extension.js';
import { hostEnvOf, partsFromEnv } from './host-env.js';
import { serveHost, type ServedHost } from './serve-host.js';

const SECRETS = { 'tick-key': 'k' };
const hosted: HostedExtension[] = [];
const served: ServedHost[] = [];

beforeEach(() => void vi.spyOn(process.stderr, 'write').mockImplementation(() => true));
afterEach(async () => {
  await Promise.all(hosted.splice(0).map((h) => h.stop()));
  for (const s of served.splice(0)) {
    s.server.close();
    await s.host.stop();
  }
  vi.restoreAllMocks();
});

const dataDir = async () => join(await tempDir('agentage-host-select-'), 'data', 'all');

describe('AGENTAGE_PARTS', () => {
  it('reads a comma list of server parts; unset or empty is every part', () => {
    expect(partsFromEnv(undefined)).toBeUndefined();
    expect(partsFromEnv(' ')).toBeUndefined();
    expect(partsFromEnv('worker')).toEqual(['worker']);
    expect(partsFromEnv('api, mcp')).toEqual(['api', 'mcp']);
    expect(hostEnvOf({ AGENTAGE_PARTS: 'worker' }).parts).toEqual(['worker']);
  });

  it('refuses another name or a repeat', () => {
    for (const value of ['ui', 'pages', 'worker,worker', 'api,', 'Worker'])
      expect(() => partsFromEnv(value), value).toThrow(/AGENTAGE_PARTS/);
  });

  it('worker only: the jobs and /health run, no api, mcp or app surface', async () => {
    const opts = { dataDir: await dataDir(), secrets: SECRETS, parts: ['worker' as const] };
    const h = await hostExtension(await allPartsPackage(), opts);
    hosted.push(h);
    const server = await startOn(h.app);
    expect(h.parts).toEqual(['worker']);
    const health = (await (await server.fetch('/health')).json()) as { data: object };
    expect(health.data).toMatchObject({ parts: ['worker'], checks: { 'job:tick': 'ok' } });
    const written = vi.mocked(process.stderr.write).mock.calls.map(([line]) => String(line));
    const events = written.filter((line) => line.includes('"health.checks"'));
    expect(events.map((line) => JSON.parse(line) as object)).toMatchObject([
      { fields: { 'agentage.health.parts': ['worker'] } },
    ]);
    for (const path of ['/api/all/ticks', '/mcp/all', '/app/all/'])
      expect((await server.fetch(path, { method: 'POST' })).status, path).toBe(404);
    await server.close();
  });

  it('refuses a part the package does not have', async () => {
    const dir = await allPartsPackage();
    const pkg = join(dir, 'package.json');
    const manifest = JSON.parse(await readFile(pkg, 'utf8')) as {
      agentage: { parts: object; settings: Record<string, unknown> };
    };
    manifest.agentage.parts = { ...manifest.agentage.parts, mcp: false };
    delete manifest.agentage.settings['mcp.listing'];
    await writeFile(pkg, JSON.stringify(manifest));
    const opts = { dataDir: await dataDir(), secrets: SECRETS, parts: ['mcp' as const] };
    await expect(hostExtension(dir, opts)).rejects.toThrow(/AGENTAGE_PARTS names mcp/);
  });

  it('the entry with AGENTAGE_PARTS=worker on every address: /health, no api', async () => {
    const secrets = await tempDir('agentage-host-select-secrets-');
    await writeFile(join(secrets, 'tick-key'), 'k');
    const env = {
      PORT: '0',
      AGENTAGE_EXTENSION_DIR: await allPartsPackage(),
      AGENTAGE_SECRETS_DIR: secrets,
      AGENTAGE_DATA_DIR: await dataDir(),
      AGENTAGE_HOST_BIND: 'all',
      AGENTAGE_ISSUER: 'https://127.0.0.1:9',
      AGENTAGE_AUDIENCE: '*.agentage.io',
      AGENTAGE_ORIGIN: 'https://all.agentage.io',
      AGENTAGE_PARTS: 'worker',
    };
    const s = await serveHost(env, { exit: vi.fn(), ready: vi.fn(), signals: [] });
    served.push(s);
    expect(s.host.parts).toEqual(['worker']);
    const url = `http://127.0.0.1:${(s.server.address() as { port: number }).port}`;
    expect((await fetch(`${url}/health`)).status).toBe(200);
    expect((await fetch(`${url}/api/all/ticks`)).status).toBe(404);
    await expect(serveHost({ ...env, AGENTAGE_PARTS: 'ui' }, { signals: [] })).rejects.toThrow(
      /AGENTAGE_PARTS/
    );
  });
});
