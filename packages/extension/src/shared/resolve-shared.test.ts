import { describe, expect, it } from 'vitest';
import { type Agentage } from './declared.js';
import { ownShared, resolveShared } from './resolve-shared.js';

const MEMORY = {
  id: 'memory',
  parts: { api: true },
  settings: {
    url: { type: 'string', default: 'http://memory', share: 'read' },
    depth: { type: 'integer', default: 2, share: 'read' },
    hidden: { type: 'string', default: 'x' },
  },
  secrets: [{ name: 'read-token', share: 'read' }, 'admin-token'],
  databases: { notes: { share: 'write' }, cache: { share: 'read' } },
} as Agentage;

const OWN = {
  id: 'sync',
  parts: { api: true },
  settings: {
    interval: { type: 'integer', default: 60 },
    'mcp.listing': { type: 'string', default: 'open' },
    'shared.userNickName': { type: 'string', default: 'friend' },
  },
  secrets: ['api-key', 'shared.github-token'],
  databases: { state: {} },
  uses: {
    settings: ['memory.url', 'memory.depth'],
    secrets: ['memory.read-token'],
    databases: ['memory.notes:write', 'memory.cache'],
  },
} as Agentage;

const OWNERS = new Map([['memory', MEMORY]]);

describe('resolveShared', () => {
  it('gives own defaults, shared and used values qualified, and the database targets', () => {
    const resolved = resolveShared(OWN, OWNERS, {
      settings: { sync: { interval: 5, stray: 1 }, shared: { userNickName: 'vova' } },
      secrets: {
        sync: { 'api-key': 'k' },
        shared: { 'github-token': 'g' },
        memory: { 'read-token': 'r' },
      },
    });
    expect(resolved.settings).toEqual({ interval: 5, 'mcp.listing': 'open' });
    expect(resolved.secrets).toEqual({ 'api-key': 'k' });
    expect(resolved.values).toEqual({
      settings: { 'shared.userNickName': 'vova', 'memory.url': 'http://memory', 'memory.depth': 2 },
      secrets: { 'shared.github-token': 'g', 'memory.read-token': 'r' },
    });
    expect(resolved.databases).toEqual({
      state: { owner: 'sync', name: 'state', mode: 'own' },
      'memory.notes': { owner: 'memory', name: 'notes', mode: 'write' },
      'memory.cache': { owner: 'memory', name: 'cache', mode: 'read' },
    });
    expect(resolved.ignored).toEqual(['stray']);
  });

  it('leaves a secret with no value out and keeps a shared key out of the own settings', () => {
    const resolved = resolveShared(OWN, OWNERS, {
      settings: { sync: { 'shared.userNickName': 'x' } },
    });
    expect(resolved.secrets).toEqual({});
    expect(resolved.values.secrets).toEqual({});
    expect(resolved.values.settings['shared.userNickName']).toBe('friend');
    expect(resolved.ignored).toEqual(['shared.userNickName']);
  });

  it('checks a used value against the owner declaration', () => {
    const run = () => resolveShared(OWN, OWNERS, { settings: { memory: { depth: 'deep' } } });
    expect(run).toThrow(expect.objectContaining({ name: 'SharedError', code: 'INVALID' }));
    expect(run).toThrow('setting memory.depth: "deep" does not fit its declaration');
  });

  it('checks own and shared values against the own declaration', () => {
    const own = () => resolveShared(OWN, OWNERS, { settings: { sync: { interval: 1.5 } } });
    expect(own).toThrow('setting sync.interval: 1.5 does not fit');
    const shared = () => resolveShared(OWN, OWNERS, { settings: { shared: { userNickName: 3 } } });
    expect(shared).toThrow(expect.objectContaining({ code: 'INVALID' }));
  });

  it('refuses a use the owner does not share, and an owner that is not given', () => {
    const hidden = { ...OWN, uses: { settings: ['memory.hidden'] } };
    expect(() => resolveShared(hidden, OWNERS, {})).toThrow(
      expect.objectContaining({ name: 'UsesError', code: 'NOT_SHARED' })
    );
    const proto = { ...OWN, uses: { settings: ['memory.constructor'] } };
    expect(() => resolveShared(proto, OWNERS, {})).toThrow(
      expect.objectContaining({ code: 'KEY_NOT_FOUND' })
    );
    expect(() => resolveShared(OWN, new Map(), {})).toThrow(
      expect.objectContaining({ code: 'OWNER_NOT_FOUND' })
    );
  });

  it('resolves a {core} value with the env given', () => {
    const resolved = resolveShared(
      OWN,
      OWNERS,
      { settings: { memory: { url: '{core}/memory' } } },
      { AGENTAGE_CORE_URL: 'http://core/' }
    );
    expect(resolved.values.settings['memory.url']).toBe('http://core/memory');
  });
});

describe('built-in object members', () => {
  it('are never read as a stored value', () => {
    const own = {
      ...OWN,
      settings: { constructor: { type: 'string', default: 'd' } },
      uses: undefined,
    } as Agentage;
    const resolved = resolveShared(own, new Map(), { settings: { tasks: { toString: 'x' } } });
    expect(resolved.settings).toEqual({ constructor: 'd' });
    expect(
      resolveShared({ ...own, id: 'tasks' }, new Map(), { settings: { tasks: { toString: 'x' } } })
        .ignored
    ).toEqual(['toString']);
    const none = resolveShared(OWN, OWNERS, { settings: {}, secrets: {} });
    expect(none.values.settings['memory.url']).toBe('http://memory');
    expect(none.secrets).toEqual({});
  });
});

describe('ownShared', () => {
  it('reads the own manifest alone: no used value, no used database', () => {
    const resolved = ownShared(OWN);
    expect(resolved.values.settings).toEqual({ 'shared.userNickName': 'friend' });
    expect(Object.keys(resolved.databases)).toEqual(['state']);
  });
});
