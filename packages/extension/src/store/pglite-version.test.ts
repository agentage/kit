import { mkdirSync, mkdtempSync, rmSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite as PGlite05 } from 'pglite05';
import { afterEach, describe, expect, it } from 'vitest';
import { createPgliteStore } from './pglite-store.js';
import { checkDataVersion, dataMajor, engineMajor, engineMajorAt } from './pglite-version.js';

const require = createRequire(import.meta.url);
const made: string[] = [];
const folder = (): string => {
  made.push(mkdtempSync(join(tmpdir(), 'pg-version-')));
  return join(made.at(-1) as string, 'data');
};
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const none = async () => undefined;

// A data folder as a host on PGlite 0.5 (PostgreSQL 18) left it.
const oldFolder = async (): Promise<string> => {
  const dataDir = folder();
  const db = new PGlite05(dataDir);
  await db.exec('create table notes (path text); insert into notes values ($$a.md$$), ($$b.md$$)');
  await db.close();
  return dataDir;
};

describe('the PostgreSQL major of a data folder', () => {
  it('each engine writes the major the table names', async () => {
    const dataDir = await oldFolder();
    expect(readFileSync(join(dataDir, 'PG_VERSION'), 'utf8').trim()).toBe('18');
    expect(engineMajorAt(require.resolve('pglite05'))).toBe(18);
    const store = createPgliteStore(none, { dataDir: folder() });
    await store.query('select 1');
    await store.close();
    expect(engineMajor()).toBe(19);
  });

  it('a folder of PGlite 0.5 is refused with both majors; it stays and opens with 0.5', async () => {
    const dataDir = await oldFolder();
    const before = readdirSync(dataDir, { recursive: true }).sort();
    const store = createPgliteStore(none, { dataDir });
    await expect(store.query('select 1')).rejects.toMatchObject({
      code: 'DATA_VERSION',
      found: 18,
      engine: 19,
      message: expect.stringContaining(`${dataDir} holds PostgreSQL 18 data`),
    });
    expect(readdirSync(dataDir, { recursive: true }).sort()).toEqual(before);
    const db = new PGlite05(dataDir);
    expect((await db.query('select count(*)::int as n from notes')).rows).toEqual([{ n: 2 }]);
    await db.close();
  });

  it('a folder of this engine opens as before and keeps its rows', async () => {
    const dataDir = folder();
    const first = createPgliteStore((s) => s.query('create table t (n int)'), { dataDir });
    await first.query('insert into t values (1)');
    await first.close();
    const again = createPgliteStore(none, { dataDir });
    expect((await again.query('select n from t')).rows).toEqual([{ n: 1 }]);
    await again.close();
  });

  it('a folder of a newer major is refused before PGlite touches it', async () => {
    const dataDir = folder();
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(join(dataDir, 'PG_VERSION'), '20\n');
    const store = createPgliteStore(none, { dataDir });
    await expect(store.query('select 1')).rejects.toThrow(
      `${dataDir} holds PostgreSQL 20 data, newer than the PostgreSQL 19 of this host: update the host`
    );
    expect(readdirSync(dataDir)).toEqual(['PG_VERSION']);
  });

  it('no file, a text that is not a number, or an unknown engine: PGlite decides', () => {
    const dataDir = folder();
    mkdirSync(dataDir, { recursive: true });
    expect(dataMajor(dataDir)).toBeUndefined();
    writeFileSync(join(dataDir, 'PG_VERSION'), 'garbage\n');
    expect(dataMajor(dataDir)).toBeUndefined();
    writeFileSync(join(dataDir, 'PG_VERSION'), '18\n');
    expect(() => checkDataVersion(dataDir, undefined)).not.toThrow();
    expect(engineMajorAt(join(tmpdir(), 'no-such', 'index.js'))).toBeUndefined();
    const nowhere = join(tmpdir(), 'no-such', 'kit.js');
    expect(engineMajor(undefined, nowhere)).toBeUndefined();
    expect(engineMajor(process.cwd(), nowhere)).toBe(19);
  });
});
