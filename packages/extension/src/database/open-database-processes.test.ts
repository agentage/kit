import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { tempDir, tempPackage } from '../test-support/packages.js';

// The built module: verify builds it (tsc -b) before the tests run.
const OPEN = fileURLToPath(new URL('../../dist/database/open-database.js', import.meta.url));
// Each starts at one time, opens own (or read), inserts one row and prints the count of tables.
const RUN = `const { openDatabase } = await import(process.argv[1]);
const [, , dataDir, ownerDir, mode, at] = process.argv;
await new Promise((r) => setTimeout(r, Number(at) - Date.now()));
const db = await openDatabase({ dataDir, ownerId: 'memory', ownerDir, name: 'notes', mode });
if (mode === 'own') await db.run("insert into notes (body) values ('x')");
const { n } = await db.get("select count(*) as n from sqlite_master where type = 'table'");
db.close();
console.log(n);`;

const FILES = Object.fromEntries(
  [1, 2, 3, 4, 5].map((n) => [
    `migrations/sqlite/notes/00${n}-step.sql`,
    n === 1 ? 'create table notes (id integer primary key, body text);' : `create table t${n} (a);`,
  ])
);

const starter = (dataDir: string, ownerDir: string, mode: string, at: number) =>
  promisify(execFile)(process.execPath, [
    '--no-warnings',
    '--input-type=module',
    '-e',
    RUN,
    OPEN,
    dataDir,
    ownerDir,
    mode,
    `${at}`,
  ]);

describe('processes that open one missing database at one time', () => {
  it('apply each migration once and all see the whole schema', async () => {
    if (!existsSync(OPEN)) throw new Error(`${OPEN} is missing: npm run build first`);
    const ownerDir = await tempPackage(FILES);
    const round = async (at: number) => {
      const dataDir = await tempDir('agentage-db-race-');
      const modes = ['own', 'own', 'read', 'own'];
      const outs = await Promise.all(modes.map((mode) => starter(dataDir, ownerDir, mode, at)));
      expect(outs.map((out) => out.stdout.trim())).toEqual(['5', '5', '5', '5']);
    };
    const at = Date.now() + 1_000;
    await Promise.all([round(at), round(at), round(at)]);
  }, 30_000);
});
