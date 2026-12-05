import { describe, expect, it } from 'vitest';
import { decodeValue, encodeValue } from './encoding.js';

describe('value encoding (spec 3.3)', () => {
  it('encodes bigint and bytes as tags, a date as ISO text, null and numbers as they are', () => {
    const row = { id: 9007199254740993n, blob: new Uint8Array([1, 2, 255]), at: new Date(0) };
    expect(encodeValue([{ ...row, n: null, x: 1.5, s: 'a' }])).toEqual([
      {
        id: { $bigint: '9007199254740993' },
        blob: { $bytes: 'AQL/' },
        at: '1970-01-01T00:00:00.000Z',
        ...{ n: null, x: 1.5, s: 'a' },
      },
    ]);
    for (const value of [NaN, Infinity, undefined, new Date(NaN), new Map()])
      expect(() => encodeValue({ value })).toThrow(/no JSON form/);
  });

  it('encodes a boolean and a null-prototype row, as postgres and node:sqlite return them', () => {
    const row = Object.assign(Object.create(null), { ok: true, no: false, id: 1n });
    expect(encodeValue([row])).toEqual([{ ok: true, no: false, id: { $bigint: '1' } }]);
  });

  it('decodes the tags both ways, and only the canonical forms', () => {
    expect(decodeValue({ $bigint: '-9223372036854775808' })).toBe(-(2n ** 63n));
    expect(decodeValue({ $bytes: 'AQL/' })).toEqual(new Uint8Array([1, 2, 255]));
    for (const value of [null, 0, 'text']) expect(decodeValue(value)).toBe(value);
    const big = [{ $bigint: '9223372036854775808' }, { $bigint: '01' }, { $bigint: '-0' }];
    const tags = [{ $bigint: 1 }, { $bytes: 'AQL' }, { $bytes: 'AQL/', x: 1 }, { $date: '1' }, {}];
    const refused = [...big, ...tags, true, [1], Infinity];
    for (const value of refused) expect(() => decodeValue(value)).toThrow();
  });
});
