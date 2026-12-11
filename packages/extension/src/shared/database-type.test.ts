import { describe, expect, it } from 'vitest';
import { DatabasesSchema } from '../manifest/share.schema.js';
import { databaseTypeOf, isForceDatabase, isGlobalDatabase, type Agentage } from './declared.js';
import { resolveShared } from './resolve-shared.js';

const parse = (entry: unknown) => DatabasesSchema.safeParse({ main: entry }).success;

describe('database type and global in the schema', () => {
  it('accepts every valid form', () => {
    for (const entry of [
      {},
      { type: 'git' },
      { type: { local: 'sqlite', cloud: 'postgres' } },
      { global: true },
      { global: false, share: 'read' },
      { share: 'write', global: true, type: 'postgres' },
      { type: 'git', force: true },
      { type: { local: 'sqlite', cloud: 'git' }, force: true },
      { type: { local: 'git', cloud: 'postgres' }, force: false },
    ])
      expect(parse(entry)).toBe(true);
  });

  it('refuses bad forms', () => {
    for (const entry of [
      { type: 'mysql' },
      { type: { local: 'sqlite' } },
      { type: { cloud: 'git' } },
      { type: { local: 'sqlite', cloud: 'git', extra: 'git' } },
      { global: 'yes' },
      { other: 1 },
      { force: 'yes' },
      // force is for a git database of the cloud only.
      { force: true },
      { type: 'postgres', force: true },
      { type: { local: 'git', cloud: 'postgres' }, force: true },
    ])
      expect(parse(entry)).toBe(false);
  });

  it('names the key when force is not on a git database of the cloud', () => {
    const parsed = DatabasesSchema.safeParse({ main: { type: 'postgres', force: true } });
    expect(parsed.success).toBe(false);
    if (parsed.success) return;
    const { path, message } = parsed.error.issues[0]!;
    expect(path).toEqual(['main', 'force']);
    expect(message).toBe('force is for a git database of the cloud only');
  });
});

describe('databaseTypeOf', () => {
  it('defaults to sqlite, takes a string for both hosts and an object by host', () => {
    expect(databaseTypeOf({}, 'local')).toBe('sqlite');
    expect(databaseTypeOf({ type: 'git' }, 'cloud')).toBe('git');
    const both = { type: { local: 'sqlite', cloud: 'postgres' } } as const;
    expect(databaseTypeOf(both, 'local')).toBe('sqlite');
    expect(databaseTypeOf(both, 'cloud')).toBe('postgres');
  });
});

describe('isGlobalDatabase', () => {
  it('is true only for global true', () => {
    expect(isGlobalDatabase({ global: true, share: 'read' })).toBe(true);
    expect(isGlobalDatabase({ global: false })).toBe(false);
    expect(isGlobalDatabase({})).toBe(false);
  });
});

describe('isForceDatabase', () => {
  it('is true for force on a git database of the cloud, and for nothing else', () => {
    expect(isForceDatabase({ type: 'git', force: true })).toBe(true);
    expect(isForceDatabase({ type: { local: 'sqlite', cloud: 'git' }, force: true })).toBe(true);
    expect(isForceDatabase({ type: 'git' })).toBe(false);
    expect(isForceDatabase({ type: 'git', force: false })).toBe(false);
    // The key counts for git only.
    expect(isForceDatabase({ force: true })).toBe(false);
    expect(isForceDatabase({ type: 'postgres', force: true })).toBe(false);
    expect(isForceDatabase({ type: { local: 'git', cloud: 'postgres' }, force: true })).toBe(false);
  });
});

describe('resolveShared database target', () => {
  it('carries the local type of an own and a used database, only when not sqlite', () => {
    const own = {
      id: 'sync',
      databases: { a: { type: 'git' }, b: {} },
      uses: { databases: ['memory.n'] },
    } as unknown as Agentage;
    const memory = {
      id: 'memory',
      databases: { n: { share: 'read', type: { local: 'postgres', cloud: 'git' } } },
    };
    const { databases } = resolveShared(
      own,
      new Map([['memory', memory as unknown as Agentage]]),
      {}
    );
    expect(databases['a']?.type).toBe('git');
    expect(databases['b']).not.toHaveProperty('type');
    expect(databases['memory.n']?.type).toBe('postgres');
  });
});
