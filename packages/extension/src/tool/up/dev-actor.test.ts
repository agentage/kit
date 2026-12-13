import { mkdtemp, writeFile } from 'node:fs/promises';
import { type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { actorClient } from '../../auth/actor-client.js';
import { actorTokens } from '../../auth/actor-tokens.js';
import { claimsOf } from '../../test-support/issuer.js';
import { API_MANIFEST } from '../../test-support/packages.js';
import { validateManifest } from '../../manifest/read-manifest.js';
import { GRANTS_FILE, writeActorFiles } from './actor-files.js';
import { composeFile } from './compose.js';
import { devActorFromEnv, newActorKey } from './dev-actor.js';
import { createIssuer, newKeys } from './dev-issuer-app.js';

const KEY = newActorKey();
let issuer: Server;
let url: string;
let grantsFile: string;
const client = (key = KEY, ext = 'probe') => actorClient({ issuer: url, ext, key });
const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'none',
    (e: { code?: string }) => e.code
  );

beforeEach(async () => {
  grantsFile = join(await mkdtemp(join(tmpdir(), 'dev-actor-')), 'grants.json');
  await writeFile(grantsFile, JSON.stringify({ '*': ['probe:read', 'probe:write'], 'u-off': [] }));
  const settings = { issuer: 'http://127.0.0.1', audience: 'localhost' };
  issuer = createIssuer(settings, newKeys(), { ext: 'probe', key: KEY, grantsFile });
  await new Promise<void>((done) => issuer.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${(issuer.address() as AddressInfo).port}`;
});
afterEach(() => void issuer.close());

describe('the actor routes of the dev issuer', () => {
  it('mints a 300 s actor token of the auth shape for a granted user', async () => {
    const { token } = await client().mint('u-a', 'write', 'nightly');
    const claims = claimsOf(`Bearer ${token}`);
    expect(claims).toMatchObject({
      sub: 'u-a',
      scope: 'probe:write',
      via: 'actor',
      act: { sub: 'ext:probe', run: 'nightly' },
    });
    expect(Number(claims['exp']) - Number(claims['iat'])).toBe(300);
    expect(String(claims['jti'])).toMatch(/^xt_[0-9a-f]{20}$/);
    expect(await client().grant('u-a')).toEqual({
      granted: true,
      scopes: ['probe:read', 'probe:write'],
    });
  });

  it('a removed grant is CONSENT_NEEDED at once; the grants file is read on each call', async () => {
    expect(await codeOf(client().mint('u-off', 'read', 'r'))).toBe('CONSENT_NEEDED');
    expect(await client().grant('u-off')).toEqual({ granted: false, scopes: [] });
    const tokens = actorTokens(client());
    const held = await tokens.token('u-a', 'write', 'r');
    await writeFile(grantsFile, JSON.stringify({ '*': [], 'u-a': ['probe:read', 'other:write'] }));
    // A held token stays good to its end (at most 5 minutes); a new mint is refused at once.
    expect(await tokens.token('u-a', 'write', 'r')).toBe(held);
    expect(await codeOf(client().mint('u-a', 'write', 'r'))).toBe('CONSENT_NEEDED');
    expect(await client().grant('u-a')).toEqual({ granted: true, scopes: ['probe:read'] });
    expect(await codeOf(client().mint('u-b', 'read', 'r'))).toBe('CONSENT_NEEDED');
  });

  it('refuses an unknown key, another extension and a browser page as auth does', async () => {
    expect(await codeOf(client(newActorKey()).mint('u-a', 'write', 'r'))).toBe('UNAVAILABLE');
    expect(await codeOf(client(KEY, 'other').mint('u-a', 'write', 'r'))).toBe('FORBIDDEN');
    const body = JSON.stringify({ extension: 'probe', user: 'u-a' });
    const headers = { 'x-agentage-actor-key': KEY, origin: 'http://localhost:4280' };
    const page = await fetch(`${url}/account/actor-grant`, { method: 'POST', headers, body });
    expect(page.status).toBe(403);
  });
});

describe('up writes the actor files and the compose wiring', () => {
  it('a manifest with a grant: the key for the granted part and the issuer only, grants for every user', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'up-actor-'));
    const pkg = validateManifest({
      ...API_MANIFEST,
      agentage: {
        ...API_MANIFEST.agentage,
        parts: { api: true, worker: true },
        system: { scopes: ['probe:write'] },
      },
    });
    const actor = await writeActorFiles(dir, pkg, undefined);
    const { readFile } = await import('node:fs/promises');
    expect(JSON.parse(await readFile(join(dir, GRANTS_FILE), 'utf8'))).toEqual({
      '*': ['probe:write'],
    });
    const tags = { api: 'i:api', worker: 'i:worker' };
    const file = composeFile({
      pkg,
      project: 'p',
      tags,
      recordFile: '/r',
      gatewayFile: '/g',
      actor,
    });
    const services = file.services as Record<
      string,
      { environment?: Record<string, string>; secrets?: string[] }
    >;
    expect(services['worker']?.secrets).toEqual(['actor-key']);
    expect(services['worker']?.environment?.['AGENTAGE_ACTOR_KEY_FILE']).toBe(
      '/run/secrets/actor-key'
    );
    expect(services['api']?.secrets).toBeUndefined();
    expect(services['issuer']?.environment?.['AGENTAGE_DEV_ACTOR_EXT']).toBe('probe');
    expect(await writeActorFiles(dir, validateManifest(API_MANIFEST), undefined)).toBeUndefined();
    // A second up keeps the key: a container that compose leaves running still matches.
    const key = await readFile(join(dir, '.agentage/secrets/actor-key'), 'utf8');
    await writeActorFiles(dir, pkg, undefined);
    expect(await readFile(join(dir, '.agentage/secrets/actor-key'), 'utf8')).toBe(key);
    expect(devActorFromEnv({})).toBeUndefined();
    const env = {
      AGENTAGE_DEV_ACTOR_EXT: 'probe',
      AGENTAGE_DEV_ACTOR_KEY_FILE: join(dir, '.agentage/secrets/actor-key'),
      AGENTAGE_DEV_GRANTS_FILE: join(dir, GRANTS_FILE),
    };
    expect(devActorFromEnv(env)).toEqual({
      ext: 'probe',
      key: key.trim(),
      grantsFile: env.AGENTAGE_DEV_GRANTS_FILE,
    });
    const named = writeActorFiles(dir, pkg, { 'actor-key': '/s' });
    await expect(named).rejects.toThrow(/declared secret actor-key/);
  });

  it('answers in the envelope of auth', async () => {
    const res = await fetch(`${url}/account/actor-token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-agentage-actor-key': KEY },
      body: JSON.stringify({ extension: 'probe', user: 'u-a', access: 'read', run: 'r' }),
    });
    expect(res.status).toBe(201);
    const { data } = (await res.json()) as { data: Record<string, unknown> };
    expect(Object.keys(data).sort()).toEqual(['expiresAt', 'extension', 'scopes', 'token']);
    expect(Date.parse(String(data['expiresAt'])) - Date.now()).toBeGreaterThan(290_000);
  });
});
