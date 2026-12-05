import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { json } from '../../extension/src/test-support/packages.js';
import { BUILT_MAIN as MAIN } from '../../extension/src/test-support/launch-spec.js';
import { forkLaunch } from './child.js';
import { permissionFlag } from './seal.js';
import { startHarness, type Harness } from './test-support/daemon-harness.js';
import {
  type KEEPER,
  KEEPER_SECRETS,
  keeperPackage,
  lonerPackage,
  readerPackage,
  scribePackage,
} from './test-support/shared-fixture.js';

const NODE = process.versions.node;
// setAuthorizer is in node:sqlite from Node 24.10; CI's Node 24 leg must run these, never skip.
const REQUIRED = process.env['REQUIRE_SQLITE_AUTHORIZER'] === '1';
const [major = 0, minor = 0] = NODE.split('.').map(Number);
const AUTHORIZER = major > 24 || (major === 24 && minor >= 10);
const WORKER = fileURLToPath(
  new URL('../../extension/dist/database/db-worker.js', import.meta.url)
);

let h: Harness;
let keeperDir = '';
type Outcome = { ok: boolean; value?: unknown; code?: string; message?: string };
const ask = async (id: string, path: string, q: Record<string, string> = {}) => {
  const res = await h.call('GET', `/api/${id}/${path}?${new URLSearchParams(q).toString()}`);
  return (res.body as { data: Outcome }).data;
};
type Row = { id: string; state: string; pid?: number; error?: string };
const row = async (id: string) =>
  ((await h.call('GET', '/host/extensions')).body as { data: Row[] }).data.find((e) => e.id === id);
const db = (id: string, name: string, op: string, sql: string, params?: unknown) =>
  ask(id, 'db', { name, op, sql, ...(params !== undefined && { params: JSON.stringify(params) }) });

const boot = async (dbMs?: number) => {
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
  h = await startHarness({ launch: forkLaunch(MAIN), dbWorker: WORKER, ...(dbMs && { dbMs }) });
  await writeFile(join(h.configDir, 'secrets.json'), json(KEEPER_SECRETS), { mode: 0o600 });
  keeperDir = await keeperPackage();
  for (const dir of [keeperDir, await readerPackage(), await scribePackage(), await lonerPackage()])
    expect((await h.call('POST', '/host/extensions', { source: dir })).status).toBe(201);
};

describe.runIf(permissionFlag(NODE))('a child of the daemon has no node:sqlite (D125.6)', () => {
  beforeAll(() => boot(), 60_000);
  afterAll(async () => {
    await h.daemon.stop();
    vi.restoreAllMocks();
  });

  it('import("node:sqlite") rejects with ERR_UNKNOWN_BUILTIN_MODULE', async () => {
    expect(await ask('loner', 'sqlite')).toMatchObject({
      ok: false,
      code: 'ERR_UNKNOWN_BUILTIN_MODULE',
    });
  });

  it('gets only the secret files it owns, declares as shared or uses with the owner share', async () => {
    expect((await ask('keeper', 'files')).value).toEqual(['private-key', 'token']);
    expect((await ask('reader', 'files')).value).toEqual(['keeper.token']);
    expect((await ask('loner', 'files')).value).toEqual([]);
    expect(await ask('reader', 'secret', { key: 'keeper.token' })).toEqual({
      ok: true,
      value: 'tok-1234',
    });
  });

  it.runIf(!AUTHORIZER)(
    'refuses every database call with NO_AUTHORIZER below Node 24.10',
    async () => {
      const got = await db('keeper', 'notes', 'all', 'SELECT 1');
      expect(got).toMatchObject({ ok: false, code: 'NO_AUTHORIZER' });
      expect(got.message).toContain('Node 24.10');
    }
  );
});

describe.runIf(AUTHORIZER || REQUIRED)('the database broker (D125.6)', () => {
  beforeAll(() => boot(), 60_000);
  afterAll(async () => {
    await h.daemon.stop();
    vi.restoreAllMocks();
  });

  it('runs on Node 24.10 or later when CI asks for it', () => expect(AUTHORIZER).toBe(true));

  it('serves the owner its own database: write, read, batch and a BLOB', async () => {
    expect(
      await db('keeper', 'notes', 'run', 'INSERT INTO notes (body) VALUES (?)', ['a'])
    ).toMatchObject({
      ok: true,
      value: { changes: 1 },
    });
    const steps = [{ sql: 'INSERT INTO notes (body) VALUES (?)', params: ['b'] }];
    expect(await db('keeper', 'notes', 'batch', '', steps)).toEqual({ ok: true });
    const rows = await db('keeper', 'notes', 'all', 'SELECT body FROM notes ORDER BY id');
    expect(rows.value).toEqual([{ body: 'a' }, { body: 'b' }]);
    expect(await ask('keeper', 'blob', { name: 'notes' })).toEqual({
      ok: true,
      value: [1, 2, 255],
    });
  });

  it('refuses ATTACH and VACUUM INTO: no file appears outside data/<user>/<id>/sqlite/', async () => {
    const out = join(h.configDir, 'data', 'keeper', 'stolen.db');
    for (const sql of [`ATTACH DATABASE '${out}' AS x`, `VACUUM INTO '${out}'`])
      expect(await db('keeper', 'notes', 'run', sql)).toMatchObject({
        ok: false,
        code: 'NOT_ALLOWED',
      });
    expect(await readdir(join(h.configDir, 'data', 'keeper'))).toEqual([]);
    expect(await readdir(join(h.configDir, 'data', '_local', 'keeper'))).toEqual(['sqlite']);
  });

  it('a read use reads and cannot write; a :write use cannot change the schema', async () => {
    expect(
      (await db('reader', 'keeper.notes', 'get', 'SELECT count(*) AS n FROM notes')).value
    ).toEqual({ n: 3 });
    expect(
      await db('reader', 'keeper.notes', 'run', "INSERT INTO notes (body) VALUES ('r')")
    ).toMatchObject({ ok: false });
    expect(
      await db('scribe', 'keeper.notes', 'run', "INSERT INTO notes (body) VALUES ('s')")
    ).toMatchObject({ ok: true });
    expect(await db('scribe', 'keeper.notes', 'run', 'CREATE TABLE t (x)')).toMatchObject({
      ok: false,
      code: 'NOT_ALLOWED',
    });
    expect(await db('scribe', 'keeper.notes', 'run', 'DROP TABLE notes')).toMatchObject({
      ok: false,
    });
  });

  it('a child with no uses entry cannot open another extension database, nor a private one', async () => {
    expect(await db('loner', 'keeper.notes', 'all', 'SELECT 1')).toMatchObject({
      code: 'UNDECLARED',
    });
    const raw = await ask('loner', 'raw', { name: 'keeper.notes', sql: 'SELECT * FROM notes' });
    expect(raw.value).toMatchObject({ ok: false, code: 'UNDECLARED' });
    const vault = await ask('reader', 'raw', { name: 'keeper.vault', sql: 'SELECT 1' });
    expect(vault.value).toMatchObject({ ok: false, code: 'UNDECLARED' });
  });

  it('an owner reload that narrows its share restarts the consumers, which fail by name', async () => {
    const pidOf = async (id: string) => (await row(id))?.pid;
    const [readerPid, scribePid] = [await pidOf('reader'), await pidOf('scribe')];
    const file = join(keeperDir, 'package.json');
    const pkg = JSON.parse(await readFile(file, 'utf8')) as { agentage: typeof KEEPER };
    pkg.agentage.databases.notes.share = 'read';
    pkg.agentage.secrets = ['token', 'private-key', 'shared.gh'];
    await writeFile(file, JSON.stringify(pkg));
    expect((await h.call('POST', '/host/extensions/keeper/reload', {})).status).toBe(200);
    expect(await row('scribe')).toMatchObject({
      state: 'failed',
      error: 'uses keeper.notes:write: keeper shares database notes to read only',
    });
    expect(await row('reader')).toMatchObject({
      state: 'failed',
      error: 'uses keeper.token: keeper does not share secret token',
    });
    expect([await pidOf('reader'), await pidOf('scribe')]).not.toContain(readerPid);
    expect(scribePid).toBeDefined();
    // A failed consumer serves nothing: no insert, no secret.
    expect(
      (await h.call('GET', '/api/scribe/db?name=keeper.notes&op=all&sql=SELECT%201')).status
    ).toBe(503);
    expect((await h.call('GET', '/api/reader/secret?key=keeper.token')).status).toBe(503);
  });

  it('removing the owner fails its consumers by name; --purge deletes its sqlite folder', async () => {
    expect((await h.call('DELETE', '/host/extensions/keeper?purge=true')).status).toBe(200);
    await expect(readdir(join(h.configDir, 'data', 'keeper'))).rejects.toThrow(/ENOENT/);
    await expect(readdir(join(h.configDir, 'data', '_local', 'keeper'))).rejects.toThrow(/ENOENT/);
    const list = (await h.call('GET', '/host/extensions')).body as {
      data: { id: string; state: string; error?: string }[];
    };
    expect(list.data.find((e) => e.id === 'reader')).toMatchObject({
      state: 'failed',
      error: 'uses keeper.color: no extension keeper is installed',
    });
  });
});

describe.runIf(AUTHORIZER || REQUIRED)('a database call past dbMs', () => {
  // Above a cold start of the database process on a busy CI machine.
  beforeAll(() => boot(4_000), 60_000);
  afterAll(async () => {
    await h.daemon.stop();
    vi.restoreAllMocks();
  });

  it(
    'answers TIMEOUT, kills the database process, and the daemon answers meanwhile',
    { timeout: 30_000 },
    async () => {
      const endless =
        'WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT count(*) FROM c';
      expect(await db('keeper', 'notes', 'get', 'SELECT 1 AS one')).toMatchObject({ ok: true });
      const pending = db('keeper', 'notes', 'get', endless);
      expect((await h.call('GET', '/health')).status).toBe(200);
      expect(await pending).toMatchObject({ ok: false, code: 'TIMEOUT' });
      expect(await db('keeper', 'notes', 'get', 'SELECT 1 AS one')).toEqual({
        ok: true,
        value: { one: 1 },
      });
    }
  );
});
