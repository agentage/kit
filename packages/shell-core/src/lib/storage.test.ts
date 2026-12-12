// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readStore, writeStore } from './storage.js';

describe('storage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('keeps a value', () => {
    writeStore('k', 'v');
    expect(readStore('k')).toBe('v');
  });

  it('never throws on blocked storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readStore('k')).toBeNull();
    expect(() => writeStore('k', 'v')).not.toThrow();
  });
});
