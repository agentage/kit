import { describe, expect, it } from 'vitest';
import { sqlitePath } from './sqlite-path.js';

const ok = { sub: 'user_1-A', ext: 'notes', name: 'lite' };
const HOSTILE = ['', '.', '..', '../x', 'a/b', '/abs', 'a\\b', '.hidden', 'a\u0000b', ' a', 'a.b'];

const refused = (parts: typeof ok) => {
  expect(() => sqlitePath('/data', parts)).toThrow(expect.objectContaining({ code: 'BAD_NAME' }));
};

describe('sqlitePath', () => {
  it('builds <dataDir>/<sub>/<ext>/sqlite/<name>/db.sqlite', () => {
    expect(sqlitePath('/data/', ok)).toBe('/data/user_1-A/notes/sqlite/lite/db.sqlite');
  });

  it('D17: refuses a hostile user id, the reserved _global and _migrations, and a long one', () => {
    for (const sub of [...HOSTILE, '_global', '_migrations', '_x', 'a'.repeat(65)])
      refused({ ...ok, sub });
    expect(sqlitePath('/data', { ...ok, sub: 'a'.repeat(64) })).toContain('/notes/');
  });

  it('D17: refuses a hostile extension id and database name', () => {
    for (const bad of [...HOSTILE, '_x', 'Notes', '1x', 'x'.repeat(33)]) {
      refused({ ...ok, ext: bad });
      refused({ ...ok, name: bad });
    }
  });
});
