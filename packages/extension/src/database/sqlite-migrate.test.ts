import { execFileSync } from 'node:child_process';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { tempDir } from '../test-support/packages.js';
import { hasAuthorizer, openDatabase } from './open-database.js';
import { type DatabaseHandle } from './sqlite-database.js';
import { migrationsIn } from './sqlite-migrate.js';

const AUTH = await hasAuthorizer();
const open: DatabaseHandle[] = [];
afterEach(() => {
  for (const db of open.splice(0)) db.close();
});

// A file the host stored, migrated at the open of an own handle.
const migrated = async (sql: string) => {
  const dir = await tempDir('agentage-migrate-');
  const migrations = join(dir, 'm');
  await mkdir(migrations);
  await writeFile(join(migrations, '001-x.sql'), sql);
  const file = join(dir, 'u', 'db.sqlite');
  const input = { dataDir: dir, ownerId: 'notes', name: 'lite', file, migrationsDir: migrations };
  const db = await openDatabase({ ...input, mode: 'own', maxBytes: 1 << 20 });
  open.push(db);
  return { db, input };
};

describe('migration files', () => {
  it('refuses a symlinked file: nothing outside the folder is read', async () => {
    const dir = await tempDir('agentage-link-');
    await writeFile(join(dir, 'secret.sql'), 'create table leaked (x);');
    await mkdir(join(dir, 'm'));
    await symlink(join(dir, 'secret.sql'), join(dir, 'm', '001-x.sql'));
    await expect(migrationsIn(join(dir, 'm'))).rejects.toMatchObject({ code: 'ELOOP' });
  });

  it('refuses a FIFO without hanging, and a file over the size cap', async () => {
    const dir = await tempDir('agentage-fifo-');
    execFileSync('mkfifo', [join(dir, '001-x.sql')]);
    await expect(migrationsIn(dir)).rejects.toThrow('not a regular file');
    const big = await tempDir('agentage-big-');
    await writeFile(join(big, '001-x.sql'), 'x'.repeat(1024 * 1024 + 1));
    await expect(migrationsIn(big)).rejects.toThrow('at most');
  });
});

describe.runIf(AUTH)('virtual tables in a migration', () => {
  it('creates fts5 and rtree tables', async () => {
    const { db } = await migrated(
      'create virtual table f using fts5(a); create virtual table r using rtree(id, x0, x1);'
    );
    const names = (await db.all("select name from sqlite_schema where name in ('f', 'r')")) as {
      name: string;
    }[];
    expect(names.map((n) => n.name).sort()).toEqual(['f', 'r']);
  });

  it('refuses dbstat as a module and as a table, in a migration and for every handle', async () => {
    await expect(migrated('create virtual table f using dbstat;')).rejects.toThrow(
      /not authorized|prohibited/
    );
    await expect(migrated('select * from dbstat;')).rejects.toThrow(/not authorized|prohibited/);
    const { input } = await migrated('create table t (x);');
    for (const mode of ['read', 'write'] as const) {
      const db = await openDatabase({ ...input, mode });
      open.push(db);
      await expect(db.all('select * from dbstat')).rejects.toMatchObject({ code: 'NOT_ALLOWED' });
    }
  });
});
