import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { signCaller } from './caller.js';
import { transactionControl } from './statement.js';

const [KEY, BIND] = [new Uint8Array(32).fill(7), '123-1733400000123456'];

describe('the signed caller value and the statement rule', () => {
  it('is sub|bind|hex HMAC-SHA256 of sub|bind with the database key', () => {
    const want = createHmac('sha256', KEY).update(`usr_a|${BIND}`).digest('hex');
    expect(signCaller(KEY, 'usr_a', BIND)).toBe(`usr_a|${BIND}|${want}`);
  });

  it('refuses a sub that could mix the parts, a bad bind and a short key', () => {
    for (const sub of ['usr|b', '', '_x', "a'b", 'a'.repeat(65)])
      expect(() => signCaller(KEY, sub, '1-2')).toThrow(/user id/);
    expect(() => signCaller(KEY, 'usr_a', '')).toThrow(/bind/);
    expect(() => signCaller(new Uint8Array(16), 'usr_a', '1-2')).toThrow(/32 bytes/);
  });

  it('finds transaction control after comments, not inside a select', () => {
    for (const sql of ['BEGIN', '/* a */ commit', '-- a\n end', 'prepare  transaction x', 'Abort'])
      expect(transactionControl(sql)).toBe(true);
    for (const sql of ['select 1', "select 'commit'", 'beginning', 'prepare p as select 1'])
      expect(transactionControl(sql)).toBe(false);
  });
});
