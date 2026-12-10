import { describe, expect, it } from 'vitest';
import { SharedError } from '../shared/shared-error.js';
import { type Database } from '../shared/shared.types.js';
import { noAdmin } from './database-path.js';
import { cappedRows, outcomeOf, runCall, sizeOf } from './db-run.js';

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ i, text: 'x'.repeat(10) }));

const fake = (all: unknown[]): Database => ({
  mode: 'own',
  admin: noAdmin(),
  all: async <Row>() => all as Row[],
  get: async <Row>() => all[0] as Row,
  run: async () => ({ changes: 1, lastInsertRowid: 1 }),
  batch: async () => undefined,
});

describe('a database call on the daemon', () => {
  it('refuses a reply past the row cap or the byte cap with TOO_LARGE', async () => {
    const caps = { maxRows: 5, maxBytes: 100 };
    await expect(runCall(fake(rows(6)), { op: 'all', sql: 's' }, caps)).rejects.toMatchObject({
      code: 'TOO_LARGE',
      message: expect.stringContaining('more than 5 rows'),
    });
    await expect(runCall(fake(rows(5)), { op: 'all', sql: 's' }, caps)).rejects.toThrow(/bytes/);
    await expect(runCall(fake(rows(1)), { op: 'get', sql: 's' }, caps)).resolves.toEqual(
      rows(1)[0]
    );
    await expect(runCall(fake([]), { op: 'batch' }, caps)).resolves.toBeUndefined();
  });

  it('sizes text, blobs and numbers', () => {
    // Each key's length, then 2 text bytes, 4 blob bytes, 8 for a number and for null.
    expect(sizeOf({ a: 'ab', b: new Uint8Array(4), c: 1, d: null })).toBe(4 + 2 + 4 + 8 + 8);
  });

  it('keeps a kit code and calls any other error BAD_SQL', () => {
    expect(outcomeOf(new SharedError('BAD_NAME', 'n'))).toEqual({
      ok: false,
      code: 'BAD_NAME',
      message: 'n',
    });
    expect(outcomeOf(new Error('no such table'))).toMatchObject({ code: 'BAD_SQL' });
    const refused = Object.assign(new Error('not authorized'), { errcode: 23 });
    expect(outcomeOf(refused)).toEqual({
      ok: false,
      code: 'NOT_ALLOWED',
      message: 'not authorized',
    });
  });
});

describe('cappedRows', () => {
  it('stops at the first row past a cap and never reads the rest', () => {
    let read = 0;
    function* endless() {
      for (;;) yield (read++, { text: 'x'.repeat(40) });
    }
    const caps = { maxRows: 100, maxBytes: 200 };
    expect(() => cappedRows(endless(), caps)).toThrow('more than 200 bytes');
    expect(read).toBe(5);
    expect(() => cappedRows(rows(3), { ...caps, maxRows: 2 })).toThrow('more than 2 rows');
    expect(cappedRows(rows(2), caps)).toHaveLength(2);
  });
});
