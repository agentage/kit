import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Database,
  cloudDatabases,
  runAsCaller,
  SharedError,
} from '@agentage/extension/internal';
import { type AuditRecord } from './audit.js';
import { KEYS } from './test-support/fixture.js';
import { git, head, workTree } from './test-support/git-client.js';
import { as, seed, SQLITE_TESTS, sqlServer } from './test-support/sql-server.js';

// The real client (ctx.db() of a cloud part, from the data env; vitest has an IPC channel, so not hostDatabases) against the real data app: no fake of either side.
const MANIFEST = {
  name: '@agentage/extension-notes',
  version: '0.1.0',
  engines: { agentage: '^0.26.0' },
  agentage: {
    id: 'notes',
    parts: { api: true },
    databases: {
      lite: {},
      ghost: {},
      files: { type: 'git' },
      pg: { type: { local: 'sqlite', cloud: 'postgres' } },
    },
  },
};
const [A, B] = ['user-a', 'user-b'];
let up: Awaited<ReturnType<typeof sqlServer>>;
let provider: NonNullable<Awaited<ReturnType<typeof cloudDatabases>>>;
let env: Record<string, string>;
const bearers: Record<string, string> = {};
// Each admin call of the client leaves one record here (doors.ts).
const records: AuditRecord[] = [];

const providerFor = async (key: string) => {
  const file = join(env['AGENTAGE_EXTENSION_DIR'] ?? '', `key-${key.slice(0, 4)}`);
  await writeFile(file, key);
  const made = await cloudDatabases({ ...env, AGENTAGE_DATA_KEY_FILE: file });
  if (!made) throw new Error('no provider');
  return made;
};
const asUser = <T>(sub: string, fn: () => Promise<T>) =>
  runAsCaller({ sub, scopes: ['notes:write'] }, fn, bearers[sub]);
const lite = () => provider('lite');
const refused = (work: Promise<unknown>) =>
  work.then(
    () => undefined,
    (e: unknown) => (e instanceof SharedError ? e.code : e)
  );

beforeAll(async () => {
  if (!SQLITE_TESTS) return;
  up = await sqlServer({ audit: { write: async (r) => void records.push(r) } });
  for (const sub of [A, B]) seed(up.dataDir, sub);
  for (const sub of [A, B]) bearers[sub] = await as(sub);
  const dir = await mkdtemp(join(tmpdir(), 'contract-'));
  await writeFile(join(dir, 'package.json'), JSON.stringify(MANIFEST));
  env = { AGENTAGE_EXTENSION_DIR: dir, AGENTAGE_DATA_URL: up.server.url };
  provider = await providerFor(KEYS.notes.service);
});
afterAll(() => up?.close());

describe.runIf(SQLITE_TESTS)('the ctx.db() cloud client against the real data service', () => {
  it('run, all, get and batch work; two users see only their own rows', async () => {
    const put = (db: Database, body: string) => db.run('INSERT INTO t (body) VALUES (?)', [body]);
    expect(await asUser(A, () => put(lite(), 'a1'))).toEqual({ changes: 1, lastInsertRowid: 1 });
    await asUser(B, () =>
      lite().batch([
        { sql: 'INSERT INTO t (body) VALUES (:b)', params: { b: 'b1' } },
        { sql: 'INSERT INTO t (body) VALUES (?)', params: ['b2'] },
      ])
    );
    const mine = (sub: string) => asUser(sub, () => lite().all('SELECT body FROM t ORDER BY id'));
    expect(await mine(A)).toEqual([{ body: 'a1' }]);
    expect(await mine(B)).toEqual([{ body: 'b1' }, { body: 'b2' }]);
    expect(await asUser(A, () => lite().get('SELECT body FROM t WHERE id = 9'))).toBeUndefined();
  });

  it('admin(reason, { user }) goes through the admin door: a record, then the database of that user', async () => {
    const boss = await as('admin-1', 'admin');
    const asAdmin = <T>(fn: () => Promise<T>) =>
      runAsCaller({ sub: 'admin-1', scopes: ['notes:admin'] }, fn, boss);
    const door = lite().admin('ticket 1', { user: B });
    expect(
      await asAdmin(() => door.run('INSERT INTO t (body) VALUES (?)', ['by admin']))
    ).toMatchObject({
      changes: 1,
    });
    const rows = await asAdmin(() => door.all('SELECT body FROM t ORDER BY id'));
    expect(rows.at(-1)).toEqual({ body: 'by admin' });
    expect(
      await refused(asAdmin(() => lite().admin('t', { user: 'admin-1' }).all('SELECT 1')))
    ).toBe('FORBIDDEN');
    expect(await refused(asUser(A, () => door.all('SELECT 1')))).toBe('FORBIDDEN');
    expect(records.map((r) => [r.type, r.adminSub, r.targetUser, r.reason, r.op])).toEqual([
      ['sqlite', 'admin-1', B, 'ticket 1', 'run'],
      ['sqlite', 'admin-1', B, 'ticket 1', 'all'],
    ]);
  });

  it('admin() on a git database: the remote carries the door, so a clone gets the repo of that user', async () => {
    const boss = await as('admin-1', 'admin');
    const asAdmin = <T>(fn: () => Promise<T>) =>
      runAsCaller({ sub: 'admin-1', scopes: ['notes:admin'] }, fn, boss);
    // The headers read the caller, so git gets them from inside the scope of that caller.
    const gitArgs = (db: Database) => {
      const remote = db.remote;
      if (!remote) throw new Error('no remote');
      const args = Object.entries(remote.headers()).flatMap(([k, v]) => [
        '-c',
        `http.extraHeader=${k}: ${v}`,
      ]);
      return { url: remote.url, args };
    };
    // User B pushes one commit through the plain handle.
    const work = await workTree(1);
    const own = await asUser(B, async () => gitArgs(provider('files')));
    expect((await git(work, [...own.args, 'push', '-q', own.url, 'main'])).code).toBe(0);
    const door = await asAdmin(async () =>
      gitArgs(provider('files').admin('ticket 2', { user: B }))
    );
    const before = records.length;
    const clone = await mkdtemp(join(tmpdir(), 'contract-git-'));
    // Protocol v0: a clone is two requests.
    const v0 = [...door.args, '-c', 'protocol.version=0'];
    expect((await git(clone, [...v0, 'clone', '-q', door.url, '.'])).code).toBe(0);
    expect(await head(clone)).toBe(await head(work));
    expect(
      records.slice(before).map((r) => [r.type, r.adminSub, r.targetUser, r.reason, r.op])
    ).toEqual([
      ['git', 'admin-1', B, 'ticket 2', 'git-upload-pack'],
      ['git', 'admin-1', B, 'ticket 2', 'git-upload-pack'],
    ]);
  });

  it('every value kind round trips; SQLite gives integers back as numbers', async () => {
    const bytes = new Uint8Array([0, 1, 255]);
    const big = 2n ** 53n + 1n;
    const sql = 'SELECT ? AS i, ? AS f, ? AS s, ? AS n, ? AS b, CAST(? AS TEXT) AS big';
    const row = await asUser(A, () => lite().get(sql, [7, 1.5, 'text', null, bytes, big]));
    expect(row).toEqual({ i: 7, f: 1.5, s: 'text', n: null, b: bytes, big: '9007199254740993' });
    // The sqlite worker reads integers as numbers: one above 2^53 is BAD_SQL, never a bigint.
    expect(await refused(asUser(A, () => lite().get('SELECT ? AS big', [big])))).toBe('BAD_SQL');
  });

  it('a column literally named $bigint holds its text; a tag is a cell, never a row', async () => {
    const sql = 'SELECT ? AS "$bigint"';
    expect(await asUser(A, () => lite().get(sql, ['hello']))).toEqual({ $bigint: 'hello' });
    expect(await asUser(A, () => lite().all(sql, [5n]))).toEqual([{ $bigint: 5 }]);
    expect(await asUser(A, () => lite().get('SELECT ? AS "$bytes"', ['AQL/']))).toEqual({
      $bytes: 'AQL/',
    });
  });

  it('each refusal of the service maps to its code', async () => {
    const read = { ...bearers, [A]: await as(A, 'read') };
    const code = (work: () => Promise<unknown>, sub = A) => refused(asUser(sub, work));
    const bomb = 'SELECT randomblob(4e8), randomblob(4e8), randomblob(4e8)';
    const attach = `ATTACH DATABASE '${up.dataDir}/x.db' AS o`;
    expect(await code(() => provider('ghost').all('SELECT 1'))).toBe('UNDECLARED');
    expect(await code(() => lite().run(attach))).toBe('NOT_ALLOWED');
    expect(await code(() => lite().get(bomb))).toBe('TOO_LARGE');
    expect(await code(() => lite().run('SELECT ?', Array(1000).fill(1)))).toBe('TOO_LARGE');
    expect(await refused(lite().all('SELECT 1'))).toBe('NO_CALLER');
    const sneak = "INSERT INTO t (body) VALUES ('r') RETURNING id";
    const asRead = runAsCaller({ sub: A, scopes: [] }, () => lite().all(sneak), read[A]);
    expect(await refused(asRead)).toBe('READ_ONLY');
    const bad = await providerFor('f'.repeat(64));
    expect(await refused(asUser(A, () => bad('lite').all('SELECT 1')))).toBe('UNAUTHORIZED');
  });
});
