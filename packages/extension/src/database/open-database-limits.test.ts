import { afterEach, describe, expect, it } from 'vitest';
import { tempDir, tempPackage } from '../test-support/packages.js';
import { hasLengthLimit, openDatabase, type OpenDatabaseInput } from './open-database.js';
import { type DatabaseHandle } from './sqlite-database.js';

const LENGTH = await hasLengthLimit();
const MIGRATIONS = { 'migrations/sqlite/notes/001-notes.sql': 'create table notes (body blob);' };

const open: DatabaseHandle[] = [];
afterEach(() => {
  for (const db of open.splice(0)) db.close();
});

const opened = async (more: Partial<OpenDatabaseInput> = {}) => {
  const input = { dataDir: await tempDir('agentage-db-limits-'), ownerId: 'memory', name: 'notes' };
  const db = await openDatabase({
    ...input,
    ownerDir: await tempPackage(MIGRATIONS),
    mode: 'own',
    ...more,
  });
  open.push(db);
  return db;
};

describe('openDatabase limits', () => {
  it.runIf(LENGTH)('refuses a string or blob over 16 MiB on a daemon handle too', async () => {
    const db = await opened();
    await expect(db.get('select randomblob(4e8) as b')).rejects.toMatchObject({
      code: 'TOO_LARGE',
    });
  });

  it('with maxBytes a write past the file size is QUOTA; the rows before it stay', async () => {
    const db = await opened({ maxBytes: 64 * 1024 });
    await db.run('insert into notes values (?)', ['kept']);
    await expect(db.run('insert into notes values (randomblob(65536))')).rejects.toMatchObject({
      code: 'QUOTA',
    });
    expect(await db.all('select body from notes')).toEqual([{ body: 'kept' }]);
  });

  it.runIf(LENGTH)(
    'takes the limits of the host: a value over length and a 17th column are refused',
    async () => {
      const limits = { length: 1024 * 1024, column: 16 };
      expect(await hasLengthLimit(limits)).toBe(true);
      const db = await opened({ limits });
      await expect(db.get('select randomblob(1048577) as b')).rejects.toMatchObject({
        code: 'TOO_LARGE',
      });
      const cols = (n: number) => Array.from({ length: n }, (_, i) => `${i} as c${i}`).join(', ');
      expect(await db.get(`select ${cols(16)}`)).toBeDefined();
      await expect(db.get(`select ${cols(17)}`)).rejects.toThrow(/too many columns/);
    }
  );
});
