import { EventEmitter } from 'node:events';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createContext } from '../context/context.js';
import { callerDatabases } from '../host/caller-databases.js';
import { childDatabases, type ParentChannel } from '../host/ipc-databases.js';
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
const reader = validateManifest({
  ...pkg,
  agentage: { ...pkg.agentage, system: { scopes: ['probe:read'], parts: ['worker'] } },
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

// A timer left behind by fn: it keeps the scope of the runAs and fires after fn ended.
const later = (work: () => Promise<unknown>) => {
  const fired = new Promise((done) => setTimeout(done, 5)).then(work);
  fired.catch(() => undefined);
  return () => fired;
};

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
      for (const more of [{ AGENTAGE_DATA_URL: 'http://d' }, { AGENTAGE_LOCAL_DB_DIR: '/d' }]) {
        const other = ctxOf(hostActor({ ...env, ...more }, pkg, ''));
        const err = await other.runAs('u-me', run, () => 1).catch((e: unknown) => e);
        expect(err).toMatchObject({
          code: 'UNAVAILABLE',
          message: expect.stringContaining('AGENTAGE_ACTOR_KEY_FILE'),
        });
      }
    } finally {
      process.send = send;
    }
  });
});

describe('runAs on a machine keeps the rules of the cloud', () => {
  it('refuses a verb outside system.scopes, a git database and a call after fn ended', async () => {
    const emitter = new EventEmitter();
    const sent: string[] = [];
    const channel: ParentChannel = {
      send: (msg, done) => {
        const m = msg as { id: number; op: string };
        sent.push(m.op);
        setImmediate(() =>
          emitter.emit('message', { type: 'agentage:db', id: m.id, ok: true, value: [] })
        );
        done?.(null);
      },
      on: (event, fn) => emitter.on(event, fn),
      once: (event, fn) => emitter.once(event, fn),
    };
    const databases = childDatabases(channel, { notes: 'own', tree: 'own' }, { tree: '/g/tree' });
    const ctx = createContext({
      pkg: reader,
      part: 'worker',
      origin: 'http://x',
      commit: 'c',
      actor: localActor('u-me', ['probe:read']),
      databases,
    });
    const before = ctx.db('tree');
    expect(before.git?.cwd).toBe('/g/tree');
    let late: (() => Promise<unknown>) | undefined;
    await ctx.runAs('u-me', run, async () => {
      await ctx.db('notes').all('SELECT 1');
      expect(await codeOf(ctx.db('notes').run('DELETE FROM t'))).toBe('FORBIDDEN');
      expect(() => ctx.db('tree').git).toThrow(expect.objectContaining({ code: 'NOT_ALLOWED' }));
      expect(() => before.git).toThrow(expect.objectContaining({ code: 'NOT_ALLOWED' }));
      late = later(() => ctx.db('notes').all('SELECT 1'));
    });
    expect(await codeOf(late!())).toBe('NOT_ALLOWED');
    expect(sent).toEqual(['all']);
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
    const readOnly = createContext({
      pkg: reader,
      part: 'worker',
      origin: 'http://x',
      commit: 'c',
      actor,
      databases,
    });
    const write = readOnly.runAs('u-a', run, () => readOnly.db('notes').run('DELETE FROM t'));
    expect(await codeOf(write)).toBe('FORBIDDEN');
    let late: (() => Promise<unknown>) | undefined;
    await ctx.runAs('u-a', run, () => void (late = later(() => ctx.db('notes').all('SELECT 1'))));
    expect(await codeOf(late!())).toBe('NOT_ALLOWED');
    const git = ctx.runAs('u-a', run, async () => ctx.db('tree').git);
    expect(await codeOf(git)).toBe('NOT_ALLOWED');
    expect(await codeOf(ctx.db('notes').all('SELECT 1'))).toBe('NO_CALLER');
    expect(opened.map((u) => u?.split('/').at(-1))).toEqual(['u-a']);
  });
});
