import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createContext } from '../context/context.js';
import { createTestContext } from '../context/test-context.js';
import { dataDatabases } from '../host/data-databases.js';
import { validateManifest } from '../manifest/read-manifest.js';
import { fakeAuth, type FakeAuth } from '../test-support/fake-auth.js';
import { API_MANIFEST } from '../test-support/packages.js';
import { actorClient } from './actor-client.js';
import { actorTokens } from './actor-tokens.js';
import { currentActor, currentBearer, currentCaller, runAsCaller } from './caller-scope.js';
import { actorFromEnv, type ActorSource } from './run-as.js';

const GRANT = { scopes: ['probe:read', 'probe:write'], parts: ['worker'] };
const manifest = (system: unknown = GRANT) =>
  validateManifest({
    ...API_MANIFEST,
    agentage: {
      ...API_MANIFEST.agentage,
      parts: { api: true, worker: true },
      databases: { notes: {}, tree: { type: 'git' } },
      ...(system !== undefined && { system }),
    },
  });
const KEY = 'ab'.repeat(16);
let auth: FakeAuth;
let sent: Record<string, string>[];
const stub: typeof fetch = async (_url, init) => {
  sent.push(init?.headers as Record<string, string>);
  return Response.json({ success: true, data: [] });
};
const sourceOf = (): ActorSource => {
  const client = actorClient({
    issuer: 'http://auth.test',
    ext: 'probe',
    key: 'cd'.repeat(32),
    fetch: auth.fetch,
  });
  return async () => ({ client, tokens: actorTokens(client) });
};
const ctxOf = (part: 'api' | 'worker' = 'worker', system?: unknown, actor = sourceOf()) => {
  const pkg = manifest(system);
  const databases = dataDatabases(pkg, { url: 'http://data.test', key: KEY, fetch: stub });
  return createContext({ pkg, part, origin: 'http://x', commit: 'c', databases, actor });
};
const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'none',
    (e: { code?: string }) => e.code
  );
const run = { run: 'nightly' };

afterEach(() => vi.unstubAllGlobals());
beforeEach(() => {
  auth = fakeAuth('probe');
  auth.grants.set('u-a', ['probe:read', 'probe:write']);
  sent = [];
});

describe('ctx.runAs', () => {
  it('sends the token of the user for each SQL call; the token is never in scope of fn', async () => {
    const ctx = ctxOf();
    const seen = await ctx.runAs('u-a', run, async () => {
      await ctx.db('notes').run('INSERT');
      await ctx.db('notes').all('SELECT');
      return { caller: currentCaller(), bearer: currentBearer() };
    });
    expect(seen).toEqual({ caller: undefined, bearer: undefined });
    expect(sent).toHaveLength(2);
    expect(sent[0]?.['authorization']).toMatch(/^Bearer aga_/);
    expect(sent[1]?.['authorization']).toBe(sent[0]?.['authorization']);
    expect(auth.calls.map((c) => c.body)).toEqual([
      { extension: 'probe', user: 'u-a', access: 'write', run: 'nightly' },
    ]);
  });

  it('is refused outside the granted parts, with system true or none, and in a user request', async () => {
    expect(await codeOf(ctxOf('api').runAs('u-a', run, () => 1))).toBe('FORBIDDEN');
    expect(await codeOf(ctxOf('worker', true).runAs('u-a', run, () => 1))).toBe('FORBIDDEN');
    expect(await codeOf(ctxOf('worker', false).runAs('u-a', run, () => 1))).toBe('FORBIDDEN');
    const ctx = ctxOf();
    const inRequest = runAsCaller({ sub: 'u-b', scopes: ['probe:write'] }, () =>
      ctx.runAs('u-a', run, () => 1)
    );
    expect(await codeOf(inRequest)).toBe('NOT_ALLOWED');
    expect(await codeOf(ctx.runAs('u-a', run, () => ctx.runAs('u-a', run, () => 1)))).toBe(
      'NOT_ALLOWED'
    );
    expect(auth.calls).toEqual([]);
  });

  it('checks the user and the run id before any call', async () => {
    const ctx = ctxOf();
    for (const sub of ['', '_global', '../u', 'a/b', 'x'.repeat(65)])
      expect(await codeOf(ctx.runAs(sub, run, () => 1))).toBe('INVALID');
    for (const id of ['', '.x', 'a b', 'x'.repeat(65)])
      expect(await codeOf(ctx.runAs('u-a', { run: id }, () => 1))).toBe('INVALID');
    expect(auth.calls).toEqual([]);
  });

  it('a write outside the manifest grant is FORBIDDEN with no auth call; a read takes write', async () => {
    const ctx = ctxOf('worker', { scopes: ['probe:read'] });
    await ctx.runAs('u-a', run, async () => {
      await ctx.db('notes').all('SELECT');
      expect(await codeOf(ctx.db('notes').run('INSERT'))).toBe('FORBIDDEN');
    });
    expect(auth.calls.map((c) => c.body['access'])).toEqual(['read']);
    const writeOnly = ctxOf('worker', { scopes: ['probe:write'] });
    await writeOnly.runAs('u-a', run, () => writeOnly.db('notes').get('SELECT'));
    expect(auth.calls.map((c) => c.body['access'])).toEqual(['read', 'write']);
  });

  it('no grant rejects the call with CONSENT_NEEDED; a git database and admin() are refused', async () => {
    const ctx = ctxOf();
    await ctx.runAs('u-b', run, async () => {
      expect(await codeOf(ctx.db('notes').all('SELECT'))).toBe('CONSENT_NEEDED');
    });
    await ctx.runAs('u-a', run, async () => {
      expect(() => ctx.db('tree').remote?.headers()).toThrow(
        expect.objectContaining({ code: 'NOT_ALLOWED' })
      );
      const admin = ctx.db('notes').admin('ticket 1', { user: 'u-c' });
      expect(await codeOf(admin.all('SELECT'))).toBe('NOT_ALLOWED');
    });
    expect(sent).toEqual([]);
  });

  it('a call after fn has ended is refused, also from a timer fn left behind', async () => {
    const ctx = ctxOf();
    let late: Promise<string | undefined> | undefined;
    await ctx.runAs('u-a', run, () => {
      late = new Promise((done) =>
        setTimeout(() => done(codeOf(ctx.db('notes').all('SELECT'))), 5)
      );
    });
    expect(await late).toBe('NOT_ALLOWED');
    expect(sent).toEqual([]);
  });
});

describe('ctx.grantFor and the actor key', () => {
  it('answers the grant of a user and mints nothing', async () => {
    const ctx = ctxOf();
    expect(await ctx.grantFor('u-a')).toEqual({
      granted: true,
      scopes: ['probe:read', 'probe:write'],
    });
    expect(await ctx.grantFor('u-b')).toEqual({ granted: false, scopes: [] });
    expect(await codeOf(ctxOf('api').grantFor('u-a'))).toBe('FORBIDDEN');
    expect(auth.calls.map((c) => c.route)).toEqual(['actor-grant', 'actor-grant']);
  });

  it('with no key file runAs is UNAVAILABLE and says why; a bad key too', async () => {
    const noKey = ctxOf('worker', GRANT, actorFromEnv({}, 'probe', 'https://auth.test'));
    const err = await noKey.runAs('u-a', run, () => 1).catch((e: unknown) => e);
    expect(err).toMatchObject({
      code: 'UNAVAILABLE',
      message: expect.stringContaining('AGENTAGE_ACTOR_KEY_FILE'),
    });
    const file = join(await mkdtemp(join(tmpdir(), 'actor-')), 'actor-key');
    await writeFile(file, 'not hex');
    const env = { AGENTAGE_ACTOR_KEY_FILE: file };
    const bad = ctxOf('worker', GRANT, actorFromEnv(env, 'probe', 'https://auth.test'));
    expect(await codeOf(bad.runAs('u-a', run, () => 1))).toBe('UNAVAILABLE');
    const pkg = manifest();
    const none = createContext({ pkg, part: 'worker', origin: 'http://x', commit: 'c' });
    expect(await codeOf(none.runAs('u-a', run, () => 1))).toBe('UNAVAILABLE');
  });

  it('reads a good key once, to the issuer with no trailing slash; a failed read is tried again', async () => {
    const file = join(await mkdtemp(join(tmpdir(), 'actor-')), 'actor-key');
    const source = actorFromEnv({ AGENTAGE_ACTOR_KEY_FILE: file }, 'probe', 'https://auth.test/');
    expect(await codeOf(source())).toBe('UNAVAILABLE');
    await writeFile(file, `${'ab'.repeat(32)}\n`);
    const actor = await source();
    expect(await source()).toBe(actor);
    const seen: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      seen.push(url);
      return Response.json({ success: true, data: { granted: true, scopes: ['probe:read'] } });
    });
    await actor.client.grant('u-a');
    expect(seen).toEqual(['https://auth.test/account/actor-grant']);
    const noIssuer = actorFromEnv({ AGENTAGE_ACTOR_KEY_FILE: file }, 'probe', '');
    expect(await codeOf(noIssuer())).toBe('UNAVAILABLE');
  });
});

describe('createTestContext runAs', () => {
  it('checks the ids, the request and nesting as a host does, and grants every user', async () => {
    const ctx = createTestContext();
    expect(await ctx.runAs('u-a', run, () => currentActor()?.sub)).toBe('u-a');
    expect(await codeOf(ctx.runAs('../u', run, () => 1))).toBe('INVALID');
    expect(await codeOf(ctx.runAs('u-a', { run: '' }, () => 1))).toBe('INVALID');
    expect(await codeOf(ctx.runAs('u-a', run, () => ctx.runAs('u-a', run, () => 1)))).toBe(
      'NOT_ALLOWED'
    );
    const inRequest = runAsCaller({ sub: 'u-b', scopes: [] }, () => ctx.runAs('u-a', run, () => 1));
    expect(await codeOf(inRequest)).toBe('NOT_ALLOWED');
    expect(await ctx.grantFor('u-a')).toEqual({ granted: true, scopes: [] });
    expect(await codeOf(ctx.grantFor(''))).toBe('INVALID');
  });
});
