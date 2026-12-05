import { describe, expect, it, vi } from 'vitest';
import { createContext } from '../context/context.js';
import { withAbsent } from '../context/secrets.js';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { API_MANIFEST } from '../test-support/packages.js';
import { sharedMembers } from './shared-members.js';
import { type Database } from './shared.types.js';

const PKG = {
  ...API_MANIFEST,
  agentage: {
    id: 'sync',
    parts: { api: true, worker: true },
    settings: {
      interval: { type: 'integer', default: 60 },
      'shared.userNickName': { type: 'string', default: 'friend' },
    },
    secrets: ['api-key', { name: 'job-key', parts: ['worker'] }, 'shared.github-token'],
    databases: { state: {} },
    uses: { settings: ['memory.url'], secrets: ['memory.read-token'], databases: ['memory.notes'] },
  },
} as ExtensionPackage;

const FAKE_DB = { mode: 'own' } as Database;

const ctxOf = (extra: Partial<Parameters<typeof createContext>[0]> = {}) =>
  createContext({
    pkg: PKG,
    part: 'api',
    origin: 'http://127.0.0.1',
    commit: '0'.repeat(40),
    secrets: Object.freeze(withAbsent({ apiKey: 'k' }, 'api', PKG)),
    ...extra,
  });

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (err) {
    return [(err as { code?: string }).code, (err as Error).message];
  }
  return undefined;
};

describe('ctx.setting', () => {
  it('reads own, shared and used keys; ctx.settings holds only own bare keys', () => {
    const ctx = ctxOf({ shared: { settings: { 'memory.url': 'http://m' } } });
    expect(ctx.settings).toEqual({ interval: 60 });
    expect(ctx.setting('sync.interval')).toBe(60);
    expect(ctx.setting('shared.userNickName')).toBe('friend');
    expect(ctx.setting('memory.url')).toBe('http://m');
  });

  it('names the manifest entry a read misses', () => {
    const ctx = ctxOf();
    expect(code(() => ctx.setting('sync.other'))).toEqual([
      'UNDECLARED',
      'setting sync.other: add "other" to agentage.settings in package.json',
    ]);
    expect(code(() => ctx.setting('shared.other'))).toEqual([
      'UNDECLARED',
      'setting shared.other: add "shared.other" to agentage.settings in package.json',
    ]);
    expect(code(() => ctx.setting('memory.depth'))).toEqual([
      'UNDECLARED',
      'setting memory.depth: add "memory.depth" to agentage.uses.settings in package.json',
    ]);
    expect(code(() => ctx.setting('sync.shared.userNickName'))?.[0]).toBe('UNDECLARED');
    expect(code(() => ctx.setting('sync.constructor'))?.[0]).toBe('UNDECLARED');
    expect(code(() => ctx.db('toString'))?.[0]).toBe('UNDECLARED');
    expect(code(() => ctx.setting('nodot'))).toEqual([
      'UNDECLARED',
      'setting nodot: not <owner>.<key>',
    ]);
  });

  it('says NO_VALUE for a used key the host did not fill', () => {
    expect(code(() => ctxOf().setting('memory.url'))).toEqual([
      'NO_VALUE',
      'setting memory.url: declared, but the host gave no value',
    ]);
  });
});

describe('ctx.secret', () => {
  it('reads own by its manifest name, shared and used from the host values', () => {
    const secrets = { 'shared.github-token': 'g', 'memory.read-token': 'r' };
    const ctx = ctxOf({ shared: { secrets } });
    expect(ctx.secret('sync.api-key')).toBe('k');
    expect(ctx.secret('shared.github-token')).toBe('g');
    expect(ctx.secret('memory.read-token')).toBe('r');
  });

  it('keeps the part scope of an own secret and names a missing entry', () => {
    const ctx = ctxOf();
    expect(() => ctx.secret('sync.job-key')).toThrow('secret job-key is not mounted in api');
    expect(code(() => ctx.secret('sync.nope'))?.[1]).toBe(
      'secret sync.nope: add "nope" to agentage.secrets in package.json'
    );
    expect(code(() => ctx.secret('memory.admin'))?.[1]).toContain('agentage.uses.secrets');
    expect(code(() => ctx.secret('shared.github-token'))?.[0]).toBe('NO_VALUE');
  });
});

describe('ctx.db', () => {
  it('asks the provider for a declared name', () => {
    const provider = vi.fn(() => FAKE_DB);
    const ctx = ctxOf({ databases: provider });
    expect(ctx.db('state')).toBe(FAKE_DB);
    expect(ctx.db('memory.notes')).toBe(FAKE_DB);
    expect(provider.mock.calls).toEqual([['state'], ['memory.notes']]);
  });

  it('names the missing entry before it says the host serves none', () => {
    const ctx = ctxOf();
    expect(code(() => ctx.db('other'))).toEqual([
      'UNDECLARED',
      'database other: add it to agentage.databases',
    ]);
    expect(code(() => ctx.db('memory.cache'))?.[1]).toBe(
      'database memory.cache: add it to agentage.uses.databases'
    );
    expect(code(() => ctx.db('state'))).toEqual([
      'UNAVAILABLE',
      'database state: this host serves no database: no daemon channel and no data service (AGENTAGE_DATA_URL)',
    ]);
  });
});

describe('sharedMembers without a manifest', () => {
  it('reads every key from the values given', () => {
    const members = sharedMembers({
      id: 'test',
      settings: { a: 1 },
      secrets: { apiKey: 'k' },
      values: { settings: { 'shared.x': 'y' }, secrets: { 'other.t': 's' } },
      databases: () => FAKE_DB,
    });
    expect(members.setting('test.a')).toBe(1);
    expect(members.setting('shared.x')).toBe('y');
    expect(members.secret('test.api-key')).toBe('k');
    expect(members.secret('other.t')).toBe('s');
    expect(members.db('any')).toBe(FAKE_DB);
    expect(code(() => members.setting('test.b'))?.[0]).toBe('NO_VALUE');
  });
});
