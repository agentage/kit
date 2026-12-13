import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { cloudDatabases, runAsCaller, SharedError } from '@agentage/extension/internal';
import { KEYS } from './test-support/fixture.js';
import { as, migrateOn, seed, SQLITE_TESTS, sqlServer } from './test-support/sql-server.js';

// The real client's global sqlite database against the real data app (the system door: no bearer).
const manifest = (id: string, system: boolean) => ({
  name: `@agentage/extension-${id}`,
  version: '0.1.0',
  engines: { agentage: '^0.26.0' },
  agentage: {
    id,
    parts: { api: true },
    databases: { lite: {}, glob: { global: true } },
    ...(system && { system }),
  },
});
let up: Awaited<ReturnType<typeof sqlServer>>;

const providerOf = async (id: string, system: boolean, key: string) => {
  const dir = await mkdtemp(join(tmpdir(), 'contract-global-'));
  await writeFile(join(dir, 'package.json'), JSON.stringify(manifest(id, system)));
  await writeFile(join(dir, 'key'), key);
  const env = { AGENTAGE_EXTENSION_DIR: dir, AGENTAGE_DATA_URL: up.server.url };
  const made = await cloudDatabases({ ...env, AGENTAGE_DATA_KEY_FILE: join(dir, 'key') });
  if (!made) throw new Error('no provider');
  return made;
};
const codeOf = (work: () => Promise<unknown>) =>
  Promise.resolve()
    .then(work)
    .then(
      () => 'none',
      (e: unknown) => (e instanceof SharedError ? e.code : String(e))
    );

beforeAll(async () => {
  if (!SQLITE_TESTS) return;
  up = await sqlServer();
  seed(up.dataDir, 'user-a');
  const files = [{ name: '001-g.sql', sql: 'CREATE TABLE g (v TEXT);' }];
  expect((await migrateOn(() => up.server)('glob', { files })).status).toBe(200);
});
afterAll(() => up?.close());

describe.runIf(SQLITE_TESTS)('a global sqlite database: the cloud client and the service', () => {
  it('a system extension reads and writes it with no caller, and inside a user request', async () => {
    const notes = await providerOf('notes', true, KEYS.notes.service);
    await notes('glob').run('INSERT INTO g (v) VALUES (?)', ['one']);
    expect(await notes('glob').all('SELECT v FROM g')).toEqual([{ v: 'one' }]);
    const request = runAsCaller(
      { sub: 'user-a', scopes: ['notes:write'] },
      () => notes('glob').all('SELECT v FROM g'),
      await as('user-a')
    );
    expect(await request).toEqual([{ v: 'one' }]);
    expect(await codeOf(async () => notes('glob').admin('reason', { user: 'user-b' }))).toBe(
      'FORBIDDEN'
    );
  });

  it('a non-system extension is refused by the client, and a forged grant by the service', async () => {
    const plain = await providerOf('notes', false, KEYS.notes.service);
    expect(await codeOf(async () => plain('glob'))).toBe('UNDECLARED');
    const forged = await providerOf('tasks', true, KEYS.tasks.service);
    expect(await codeOf(() => forged('glob').all('SELECT v FROM g'))).toBe('UNAUTHORIZED');
  });

  it('a per-user database with no caller is still NO_CALLER', async () => {
    const notes = await providerOf('notes', true, KEYS.notes.service);
    expect(await codeOf(() => notes('lite').all('SELECT 1'))).toBe('NO_CALLER');
  });

  it('another extension never reaches the global database of notes', async () => {
    const tasks = await providerOf('tasks', true, KEYS.tasks.service);
    expect(await codeOf(() => tasks('glob').run('INSERT INTO g (v) VALUES (?)', ['x']))).toBe(
      'UNAUTHORIZED'
    );
    const notes = await providerOf('notes', true, KEYS.notes.service);
    expect(await notes('glob').all('SELECT v FROM g')).toEqual([{ v: 'one' }]);
  });
});
