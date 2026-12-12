import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { databaseOf } from './sqlite-database.js';

const BIG = 2n ** 60n;

describe('the SQLite handle', () => {
  it('reads an integer past 2^53 as a bigint and a safe one as a number', async () => {
    const db = databaseOf(new DatabaseSync(':memory:'), 'own');
    await db.run('create table t (n integer)');
    await db.run('insert into t values (?), (?), (?)', [BIG, 5n, -(2n ** 62n)]);
    expect(await db.get('select n from t where n = ?', [BIG])).toEqual({ n: BIG });
    expect(await db.all('select n from t order by n')).toEqual([
      { n: -(2n ** 62n) },
      { n: 5 },
      { n: BIG },
    ]);
    expect(await db.get('select max(n) as m from t')).toEqual({ m: BIG });
    expect(await db.run('insert into t values (?)', [7])).toEqual({
      changes: 1,
      lastInsertRowid: 4,
    });
  });
});
