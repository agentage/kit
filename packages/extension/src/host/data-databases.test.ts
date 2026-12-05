import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { runAsCaller } from '../auth/caller-scope.js';
import { createContext } from '../context/context.js';
import { type ErrorCode } from '../envelope/codes.js';
import { fail, type Failure } from '../envelope/envelope.js';
import { validateManifest } from '../manifest/read-manifest.js';
import { SharedError } from '../shared/shared-error.js';
import { fakeDataService, type FakeDataService } from '../test-support/fake-data-service.js';
import { API_MANIFEST, json, tempPackage } from '../test-support/packages.js';
import { cloudDatabases, dataDatabases, type DataTarget } from './data-databases.js';

const PKG = validateManifest({
  ...API_MANIFEST,
  agentage: {
    ...API_MANIFEST.agentage,
    databases: {
      notes: {},
      shared: { global: true },
      tree: { type: 'git' },
      both: { type: { local: 'sqlite', cloud: 'postgres' } },
    },
    uses: { databases: ['memory.notes'] },
  },
});
const TOKENS = { a: 'aga_token-of-a', b: 'aga_token-of-b' };
const as = <T>(user: 'a' | 'b', fn: () => Promise<T>) =>
  runAsCaller({ sub: user, scopes: ['probe:write'] }, fn, `Bearer ${TOKENS[user]}`);

let svc: FakeDataService;
const BASE = { pkg: PKG, part: 'api', origin: 'http://x', commit: 'c' } as const;
const ctxOf = (t: Partial<DataTarget> = {}) =>
  createContext({ ...BASE, databases: dataDatabases(PKG, { url: svc.url, key: svc.key, ...t }) });
const refusalOf = (p: Promise<unknown>) =>
  p.then(
    () => undefined,
    (e: unknown) => e as SharedError
  );

beforeAll(async () => (svc = await fakeDataService()));
afterAll(() => svc.close());
beforeEach(() => svc.refuse(undefined));

describe('ctx.db() in the cloud: the data service over HTTP', () => {
  it('two users run the same ctx.db("notes") code and each gets their own rows', async () => {
    const db = ctxOf().db('notes');
    expect(db.mode).toBe('own');
    const write = (text: string) => db.run('INSERT INTO t VALUES (?, ?)', [text, 7n]);
    expect(await as('a', () => write('of a'))).toEqual({ changes: 1, lastInsertRowid: 1 });
    await as('b', () => db.batch([{ sql: 'INSERT', params: { b: new Uint8Array([1, 2]) } }]));
    const rows = await as('a', () => db.all('SELECT'));
    expect(rows).toEqual([{ sql: 'INSERT INTO t VALUES (?, ?)', params: ['of a', 7n] }]);
    expect(await as('b', () => db.get('SELECT'))).toMatchObject({
      params: { b: new Uint8Array([1, 2]) },
    });
    const last = svc.seen.at(-1);
    expect(last?.path).toBe('/v1/db/notes/sql');
    expect(last?.headers['x-agentage-service']).toBe(svc.key);
    expect(last?.headers.authorization).toBe(`Bearer ${TOKENS.b}`);
    expect(await as('a', async () => db.batch([]))).toBeUndefined();
    const c = { sub: 'c', scopes: [] };
    expect(await runAsCaller(c, () => db.get('SELECT'), 'Bearer c')).toBeUndefined();
  });

  it('no request in scope is NO_CALLER and sends nothing', async () => {
    const sent = svc.seen.length;
    const err = await refusalOf(ctxOf().db('notes').all('SELECT'));
    expect(err instanceof SharedError && err.code).toBe('NO_CALLER');
    expect(err?.message).toContain('a worker needs the system grant');
    expect(svc.seen.length).toBe(sent);
  });

  it('refuses a shared, global or non-sqlite database before any call', () => {
    const ctx = ctxOf();
    for (const name of ['memory.notes', 'shared', 'tree', 'both'])
      expect(() => ctx.db(name)).toThrow(expect.objectContaining({ code: 'UNDECLARED' }));
  });

  it('maps each refusal of the service to the code the local handle throws', async () => {
    const kept = 'UNDECLARED NOT_ALLOWED READ_ONLY TOO_LARGE QUOTA BUSY BAD_SQL'.split(' ');
    const wire = 'NOT_FOUND FORBIDDEN FORBIDDEN PAYLOAD_TOO_LARGE PAYLOAD_TOO_LARGE RATE_LIMITED';
    const wires = [...wire.split(' '), 'VALIDATION_ERROR'] as ErrorCode[];
    const cases: (readonly [Failure, string])[] = [
      ...kept.map((code, i) => [fail(wires[i] ?? 'INTERNAL', 'no', { code }), code] as const),
      ...['UNAVAILABLE', 'UNAUTHORIZED', 'FORBIDDEN'].map(
        (c) => [fail(c as ErrorCode, 'no'), c] as const
      ),
      [fail('INTERNAL', 'no'), 'UNAVAILABLE'],
      [fail('VALIDATION_ERROR', 'no'), 'INVALID'],
    ];
    const db = ctxOf().db('notes');
    for (const [failure, code] of cases) {
      svc.refuse(failure);
      const err = await as('a', () => refusalOf(db.run('UPDATE')));
      expect([err?.code, err?.message]).toEqual([code, 'database notes: no']);
    }
  });

  it('a wrong service key is UNAUTHORIZED; the key and the token are in no message', async () => {
    const db = ctxOf({ key: 'cd'.repeat(16) }).db('notes');
    const err = await as('a', () => refusalOf(db.all('SELECT')));
    expect(err?.code).toBe('UNAUTHORIZED');
    for (const text of [svc.key, 'cd'.repeat(16), TOKENS.a])
      expect(`${err?.message} ${err?.stack}`).not.toContain(text);
  });

  it('checks the caps before sending', async () => {
    const db = ctxOf().db('notes');
    const many = Array.from({ length: 1000 }, () => 1);
    const big = 'x'.repeat(8 * 1024 * 1024);
    for (const work of [() => db.run('UPDATE', many), () => db.run(big)])
      expect((await as('a', () => refusalOf(work())))?.code).toBe('TOO_LARGE');
  });

  it('retries a read once on a connection error, a write never; a timeout is TIMEOUT', async () => {
    let calls = 0;
    const down: typeof fetch = async () => (calls++, Promise.reject(new TypeError('fetch failed')));
    const db = ctxOf({ fetch: down }).db('notes');
    expect((await as('a', () => refusalOf(db.get('SELECT'))))?.code).toBe('UNAVAILABLE');
    expect(calls).toBe(2);
    expect((await as('a', () => refusalOf(db.run('UPDATE'))))?.code).toBe('UNAVAILABLE');
    expect(calls).toBe(3);
    const hang: typeof fetch = (_url, init) =>
      new Promise((_ok, reject) =>
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason))
      );
    const slow = ctxOf({ fetch: hang, waitMs: 20 }).db('notes');
    expect((await as('a', () => refusalOf(slow.all('SELECT'))))?.code).toBe('TIMEOUT');
  });
});

describe('cloudDatabases: the data env', () => {
  it('is none without the env, so ctx.db() stays UNAVAILABLE as today', async () => {
    expect(await cloudDatabases({})).toBeUndefined();
    expect(() => createContext(BASE).db('notes')).toThrow(
      expect.objectContaining({ code: 'UNAVAILABLE' })
    );
  });

  it('stops the start on half an env or a bad key, and serves with both', async () => {
    const dir = await tempPackage({ 'package.json': json(PKG) });
    const env = { AGENTAGE_EXTENSION_DIR: dir, AGENTAGE_DATA_URL: `${svc.url}/` };
    await expect(cloudDatabases(env)).rejects.toThrow('set together or not at all');
    await writeFile(join(dir, 'key'), 'not hex');
    const bad = { ...env, AGENTAGE_DATA_KEY_FILE: join(dir, 'key') };
    await expect(cloudDatabases(bad)).rejects.toThrow('not 32 to 256 hex');
    await expect(
      cloudDatabases({ ...bad, AGENTAGE_DATA_KEY_FILE: join(dir, 'none') })
    ).rejects.toThrow('cannot be read');
    await writeFile(join(dir, 'key'), `${svc.key}\n`);
    const db = (await cloudDatabases(bad))?.('notes');
    expect(await as('a', async () => db?.all('SELECT'))).toBeInstanceOf(Array);
  });
});
