import { describe, expect, it } from 'vitest';
import { isSharedKey, parseDatabaseUse, parseQualifiedKey, qualify } from './qualified-key.js';

describe('qualified keys', () => {
  it('splits on the first dot: hyphenated ids, dotted keys, shared', () => {
    expect(parseQualifiedKey('echo.prefix')).toEqual({ owner: 'echo', key: 'prefix' });
    expect(parseQualifiedKey('my-ext.echo.prefix')).toEqual({
      owner: 'my-ext',
      key: 'echo.prefix',
    });
    expect(parseQualifiedKey('shared.userNickName')).toEqual({
      owner: 'shared',
      key: 'userNickName',
    });
    expect(parseQualifiedKey('memory.openai-key')).toEqual({ owner: 'memory', key: 'openai-key' });
  });

  it('refuses a key with no owner or no key', () => {
    for (const bad of ['prefix', '.prefix', 'echo.', ''])
      expect(() => parseQualifiedKey(bad)).toThrow(`${bad} is not a qualified key`);
  });

  it('qualifies a bare key with its owner and keeps a shared key as it is', () => {
    expect(qualify('echo', 'echo.prefix')).toBe('echo.echo.prefix');
    expect(qualify('my-ext', 'github-token')).toBe('my-ext.github-token');
    expect(qualify('echo', 'shared.userNickName')).toBe('shared.userNickName');
    expect(isSharedKey('shared.x')).toBe(true);
    expect(isSharedKey('sharedx.y')).toBe(false);
  });

  it('reads a database use with and without :write', () => {
    expect(parseDatabaseUse('notes.main')).toEqual({ owner: 'notes', name: 'main', write: false });
    expect(parseDatabaseUse('my-notes.cache-db:write')).toEqual({
      owner: 'my-notes',
      name: 'cache-db',
      write: true,
    });
  });
});
