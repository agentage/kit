import { describe, expect, it } from 'vitest';
import { decodeReply, encodeValue } from './value-encoding.js';

describe('the value encoding of the data service (spec 3.3)', () => {
  it('a bigint and bytes go out tagged and come back; an object that is no tag stays', () => {
    const row = { id: 2n ** 62n, raw: new Uint8Array([1, 2]), text: 'x', n: null, list: [1] };
    const wire = JSON.parse(JSON.stringify(encodeValue([row]))) as [{ raw: unknown }];
    expect(wire[0].raw).toEqual({ $bytes: 'AQI=' });
    expect(decodeReply(wire)).toEqual([row]);
    expect(decodeReply({ $bigint: 1, other: 'x' })).toEqual({ $bigint: 1, other: 'x' });
    for (const bad of [{ $bigint: '01' }, { $bytes: '!' }])
      expect(() => decodeReply([{ v: bad }])).toThrow();
    expect(decodeReply([{ $bigint: 'text' }])).toEqual([{ $bigint: 'text' }]);
    expect(decodeReply([{ $bigint: { $bigint: '5' } }])).toEqual([{ $bigint: 5n }]);
  });
});
