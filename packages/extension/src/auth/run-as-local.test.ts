import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createContext } from '../context/context.js';
import { callerDatabases } from '../host/caller-databases.js';
import { validateManifest } from '../manifest/read-manifest.js';
import { API_MANIFEST } from '../test-support/packages.js';
import { type DatabaseHandle } from '../database/sqlite-database.js';
import { type ActorSource } from './run-as.js';
import { hostActor, localActor } from './run-as-local.js';

const pkg = validateManifest({
  ...API_MANIFEST,
  agentage: {
    ...API_MANIFEST.agentage,
    parts: { api: true, worker: true },
    databases: { notes: {}, tree: { type: 'git' } },
    system: { scopes: ['probe:write'], parts: ['worker'] },
  },
});
const run = { run: 'nightly' };
const ctxOf = (
  actor: ActorSource,
  databases = callerDatabases(pkg, { dir: '/x', ownerDir: '/x', postgres: false })
) => createContext({ pkg, part: 'worker', origin: 'http://x', commit: 'c', actor, databases });
const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'none',
    (e: { code?: string }) => e.code
  );

afterEach(() => vi.unstubAllGlobals());

describe('runAs on a machine (a child of the daemon)', () => {
  it('acts only for the signed-in user, with no token; another user or none is FORBIDDEN', async () => {
    const ctx = ctxOf(localActor('u-me', ['probe:write']));
    expect(await ctx.runAs('u-me', run, () => 'ran')).toBe('ran');
    expect(await codeOf(ctx.runAs('u-other', run, () => 1))).toBe('FORBIDDEN');
    expect(await codeOf(ctxOf(localActor(undefined, [])).runAs('u-me', run, () => 1))).toBe(
      'FORBIDDEN'
    );
    expect(await ctx.grantFor('u-me')).toEqual({ granted: true, scopes: ['probe:write'] });
    expect(await ctx.grantFor('u-other')).toEqual({ granted: false, scopes: [] });
  });

  it('a child of the daemon gets the local user; a host with the data env or a local stack does not', async () => {
    const send = process.send;
    process.send = (() => true) as typeof process.send;
    try {
      const env = { AGENTAGE_USER_SUB: 'u-me' };
      const local = ctxOf(hostActor(env, pkg, ''));
      expect(await codeOf(local.runAs('u-other', run, () => 1))).toBe('FORBIDDEN');
      expect(await local.runAs('u-me', run, () => 'ran')).toBe('ran');
      const cloud = ctxOf(hostActor({ ...env, AGENTAGE_DATA_URL: 'http://d' }, pkg, ''));
      const err = await cloud.runAs('u-me', run, () => 1).catch((e: unknown) => e);
      expect(err).toMatchObject({
        code: 'UNAVAILABLE',
        message: expect.stringContaining('AGENTAGE_ACTOR_KEY_FILE'),
      });
    } finally {
      process.send = send;
    }
  });
});

describe('runAs on a local stack (up --docker)', () => {
  it('opens the folder of the runAs user after the dev issuer minted; a refusal opens nothing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'run-as-local-'));
    const opened: (string | undefined)[] = [];
    const open = async (input: { user?: string }) => {
      opened.push(input.user);
      return { all: async () => [] } as unknown as DatabaseHandle;
    };
    const databases = callerDatabases(pkg, {
      dir,
      ownerDir: dir,
      postgres: false,
      open: open as never,
    });
    const grants = new Set(['u-a']);
    const actor: ActorSource = async () => ({
      client: { grant: async () => ({ granted: true, scopes: [] }) },
      tokens: {
        token: async (sub) => {
          if (!grants.has(sub)) throw Object.assign(new Error('no'), { code: 'CONSENT_NEEDED' });
          return 'aga_x';
        },
      },
    });
    const ctx = ctxOf(actor, databases);
    await ctx.runAs('u-a', run, () => ctx.db('notes').all('SELECT 1'));
    expect(await codeOf(ctx.runAs('u-b', run, () => ctx.db('notes').all('SELECT 1')))).toBe(
      'CONSENT_NEEDED'
    );
    const git = ctx.runAs('u-a', run, async () => ctx.db('tree').git);
    expect(await codeOf(git)).toBe('NOT_ALLOWED');
    expect(await codeOf(ctx.db('notes').all('SELECT 1'))).toBe('NO_CALLER');
    expect(opened.map((u) => u?.split('/').at(-1))).toEqual(['u-a']);
  });
});
