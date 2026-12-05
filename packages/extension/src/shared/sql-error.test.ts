import { describe, expect, it } from 'vitest';
import { SharedError } from './shared-error.js';
import { sqlError } from './sql-error.js';

const sqlite = (errcode: number, message: string) => Object.assign(new Error(message), { errcode });

describe('sqlError', () => {
  it('maps the SQLite result codes, extended codes included, to named codes', () => {
    expect(sqlError(sqlite(23, 'not authorized')).code).toBe('NOT_ALLOWED');
    expect(sqlError(sqlite(8, 'attempt to write a readonly database')).code).toBe('READ_ONLY');
    expect(sqlError(sqlite(8 | (1 << 8), 'readonly')).code).toBe('READ_ONLY');
    expect(sqlError(sqlite(5, 'database is locked')).code).toBe('BUSY');
    expect(sqlError(sqlite(13, 'database or disk is full')).code).toBe('QUOTA');
    expect(sqlError(sqlite(18, 'string or blob too big')).code).toBe('TOO_LARGE');
    expect(sqlError(sqlite(1, 'no such table: t')).code).toBe('BAD_SQL');
    const fn = sqlite(1, 'not authorized to use function: load_extension');
    expect(sqlError(fn).code).toBe('NOT_ALLOWED');
  });

  it('keeps the message, keeps a kit error as it is, and calls any other throw BAD_SQL', () => {
    expect(sqlError(sqlite(1, 'near "x": syntax error'))).toMatchObject({
      name: 'SharedError',
      message: 'near "x": syntax error',
    });
    const own = new SharedError('NO_TRANSACTION', 'n');
    expect(sqlError(own)).toBe(own);
    expect(sqlError('boom')).toMatchObject({ code: 'BAD_SQL', message: 'boom' });
  });
});
