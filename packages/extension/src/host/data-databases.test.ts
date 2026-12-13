import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runAsCaller } from '../auth/caller-scope.js';
import { createContext } from '../context/context.js';
import { type ErrorCode } from '../envelope/codes.js';
import { errorEnvelope, fail, type Failure } from '../envelope/envelope.js';
import { validateManifest } from '../manifest/read-manifest.js';
import { SharedError } from '../shared/shared-error.js';
import { API_MANIFEST, json, tempPackage } from '../test-support/packages.js';
import { cloudDatabases, dataDatabases, hostDatabases, type DataTarget } from './data-databases.js';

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
const KEY = 'ab'.repeat(16);
const TOKENS = { a: 'aga_token-of-a', b: 'aga_token-of-b' };
const as = <T>(user: 'a' | 'b', fn: () => Promise<T>) =>
  runAsCaller({ sub: user, scopes: ['probe:write'] }, fn, `Bearer ${TOKENS[user]}`);

type Sent = { url: string; headers: Record<string, string>; body: unknown };
const sent: Sent[] = [];
let reply: () => Response = () => ok(null);
const ok = (data: unknown) => Response.json({ success: true, data });
const refuse = (failure: Failure, status = failure.status ?? 500) =>
  Response.json(errorEnvelope(failure, 'agcid-1'), { status });
// A stub of the service: it records each call and answers `reply`; the real one is in packages/data.
const stub: typeof fetch = async (url, init) => {
  const body: unknown = init?.body === undefined ? undefined : JSON.parse(String(init.body));
  sent.push({ url: String(url), headers: init?.headers as Record<string, string>, body });
  return reply();
};

const BASE = { pkg: PKG, part: 'api', origin: 'http://x', commit: 'c' } as const;
const ctxOf = (t: Partial<DataTarget> = {}) =>
  createContext({
    ...BASE,
    databases: dataDatabases(PKG, { url: 'http://data.test', key: KEY, fetch: stub, ...t }),
  });
const refusalOf = (p: Promise<unknown>) =>
  p.then(
    () => undefined,
    (e: unknown) => e as SharedError
  );

beforeEach(() => ((sent.length = 0), (reply = () => ok(null))));

describe('ctx.db() in the cloud: the data service over HTTP', () => {
  it('sends the key and the bearer of the user in scope, the values tagged, and decodes the reply', async () => {
    const db = ctxOf().db('notes');
    expect(db.mode).toBe('own');
    reply = () => ok({ changes: 1, lastInsertRowid: 1 });
    expect(await as('a', () => db.run('INSERT', ['x', 7n, new Uint8Array([1, 2])]))).toEqual({
      changes: 1,
      lastInsertRowid: 1,
    });
    reply = () => ok([{ id: { $bigint: '9007199254740993' }, raw: { $bytes: 'AQI=' }, t: 'x' }]);
    const rows = await as('b', () => db.all('SELECT'));
    expect(rows).toEqual([{ id: 9007199254740993n, raw: new Uint8Array([1, 2]), t: 'x' }]);
    expect(sent[0]?.body).toEqual({
      op: 'run',
      sql: 'INSERT',
      params: ['x', { $bigint: '7' }, { $bytes: 'AQI=' }],
    });
    const last = sent.at(-1);
    expect(last?.url).toBe('http://data.test/v1/db/notes/sql');
    expect(last?.headers['x-agentage-service']).toBe(KEY);
    expect(last?.headers['authorization']).toBe(`Bearer ${TOKENS.b}`);
    reply = () => ok(null);
    expect(await as('a', () => db.get('SELECT'))).toBeUndefined();
    expect(await as('a', async () => db.batch([{ sql: 'X', params: { b: 1 } }]))).toBeUndefined();
    expect(sent.at(-1)?.body).toEqual({ op: 'batch', steps: [{ sql: 'X', params: { b: 1 } }] });
  });

  it('no request in scope is NO_CALLER and sends nothing', async () => {
    const err = await refusalOf(ctxOf().db('notes').all('SELECT'));
    expect(err instanceof SharedError && err.code).toBe('NO_CALLER');
    expect(err?.message).toContain('a worker needs the system grant');
    expect(sent).toEqual([]);
  });

  it('refuses a shared, global or undeclared database before any call', () => {
    const ctx = ctxOf();
    for (const name of ['memory.notes', 'shared', 'ghost'])
      expect(() => ctx.db(name)).toThrow(expect.objectContaining({ code: 'UNDECLARED' }));
  });

  it('a global sqlite database of a system extension: the key and no bearer, with no door', async () => {
    const system = validateManifest({
      ...API_MANIFEST,
      agentage: {
        ...API_MANIFEST.agentage,
        databases: { routing: { global: true }, gpg: { type: 'postgres', global: true } },
        system: true,
      },
    });
    const db = dataDatabases(system, { url: 'http://data.test', key: KEY, fetch: stub });
    await db('routing').all('SELECT');
    await as('a', () => db('routing').run('INSERT'));
    expect(sent).toHaveLength(2);
    for (const { headers } of sent) {
      expect(headers).toMatchObject({ 'x-agentage-service': KEY });
      expect(headers).not.toHaveProperty('authorization');
      expect(headers).not.toHaveProperty('x-agentage-for-user');
    }
    expect(() => db('routing').admin('why', { user: 'u_2' })).toThrow(
      expect.objectContaining({ code: 'FORBIDDEN' })
    );
    expect(() => db('gpg')).toThrow(expect.objectContaining({ code: 'UNDECLARED' }));
  });

  it('a postgres database takes the same route; its run has no row id', async () => {
    reply = () => ok({ changes: 2 });
    const ran = await as('a', () => ctxOf().db('both').run('UPDATE'));
    expect(ran).toEqual({ changes: 2, lastInsertRowid: 0 });
    expect(sent[0]?.url).toBe('http://data.test/v1/db/both/sql');
  });

  it('a git database is a remote: the URL, and headers of the user in scope at each call', async () => {
    const db = ctxOf().db('tree');
    expect(db.remote?.url).toBe('http://data.test/v1/git/tree/repo.git');
    const headers = (user: 'a' | 'b') => as(user, async () => db.remote?.headers());
    expect(await headers('a')).toEqual({
      'x-agentage-service': KEY,
      authorization: `Bearer ${TOKENS.a}`,
    });
    expect((await headers('b'))?.['authorization']).toBe(`Bearer ${TOKENS.b}`);
    expect(() => db.remote?.headers()).toThrow(expect.objectContaining({ code: 'NO_CALLER' }));
    expect((await as('a', () => refusalOf(db.all('SELECT 1'))))?.code).toBe('NOT_ALLOWED');
    expect(JSON.stringify(db)).not.toContain(KEY);
    expect(sent).toEqual([]);
  });

  it('the named repos of a git database: the URL of one, the list, the drop, and a bad name', async () => {
    const remote = ctxOf().db('tree').remote!;
    expect(remote.repo?.('notes')).toBe('http://data.test/v1/git/tree/notes/repo.git');
    // A path made only of dots is no name of a repo: refused before a request.
    for (const bad of ['', '.', '..', 'a/b', 'a.b', '_a', 'x'.repeat(65)])
      expect(() => remote.repo?.(bad)).toThrow(expect.objectContaining({ code: 'BAD_NAME' }));
    expect((await refusalOf(remote.drop!('.')))?.code).toBe('BAD_NAME');
    expect(sent).toEqual([]);
    reply = () => ok(['notes', 'work']);
    expect(await as('a', () => remote.repos!())).toEqual(['notes', 'work']);
    reply = () => new Response(null, { status: 204 });
    expect(await as('a', () => remote.drop!('work'))).toBeUndefined();
    expect(sent).toEqual([
      {
        url: 'http://data.test/v1/git/tree',
        headers: { 'x-agentage-service': KEY, authorization: `Bearer ${TOKENS.a}` },
        body: undefined,
      },
      {
        url: 'http://data.test/v1/git/tree/work',
        headers: { 'x-agentage-service': KEY, authorization: `Bearer ${TOKENS.a}` },
        body: undefined,
      },
    ]);
  });

  it('the list is tried once more on a connection error, the drop never; with no request both send nothing', async () => {
    let calls = 0;
    const down: typeof fetch = async () => (calls++, Promise.reject(new TypeError('fetch failed')));
    const remote = ctxOf({ fetch: down }).db('tree').remote!;
    expect((await as('a', () => refusalOf(remote.repos!())))?.code).toBe('UNAVAILABLE');
    expect(calls).toBe(2);
    expect((await as('a', () => refusalOf(remote.drop!('work'))))?.code).toBe('UNAVAILABLE');
    expect(calls).toBe(3);
    expect((await refusalOf(remote.repos!()))?.code).toBe('NO_CALLER');
    expect((await refusalOf(remote.drop!('work')))?.code).toBe('NO_CALLER');
    expect(calls).toBe(3);
    // The members are there for a git database only.
    expect(ctxOf().db('notes').remote).toBeUndefined();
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
      reply = () => refuse(failure);
      const err = await as('a', () => refusalOf(db.run('UPDATE')));
      expect([err?.code, err?.message]).toEqual([code, 'database notes: no']);
    }
  });

  it('a wrong service key is UNAUTHORIZED; the key and the token are in no message', async () => {
    const db = ctxOf({ key: 'cd'.repeat(16) }).db('notes');
    reply = () => refuse(fail('UNAUTHORIZED', 'Needs a service key'));
    const err = await as('a', () => refusalOf(db.all('SELECT')));
    expect(err?.code).toBe('UNAUTHORIZED');
    for (const text of [KEY, 'cd'.repeat(16), TOKENS.a])
      expect(`${err?.message} ${err?.stack}`).not.toContain(text);
  });

  it('checks the caps before sending', async () => {
    const db = ctxOf().db('notes');
    const many = Array.from({ length: 1000 }, () => 1);
    const big = 'x'.repeat(8 * 1024 * 1024);
    for (const work of [() => db.run('UPDATE', many), () => db.run(big)])
      expect((await as('a', () => refusalOf(work())))?.code).toBe('TOO_LARGE');
    expect(sent).toEqual([]);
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
    const env = { AGENTAGE_EXTENSION_DIR: dir, AGENTAGE_DATA_URL: 'http://data.test/' };
    await expect(cloudDatabases(env)).rejects.toThrow('set together or not at all');
    await writeFile(join(dir, 'key'), 'not hex');
    const bad = { ...env, AGENTAGE_DATA_KEY_FILE: join(dir, 'key') };
    await expect(cloudDatabases(bad)).rejects.toThrow('not 32 to 256 hex');
    await expect(
      cloudDatabases({ ...bad, AGENTAGE_DATA_KEY_FILE: join(dir, 'none') })
    ).rejects.toThrow('cannot be read');
    await writeFile(join(dir, 'key'), `${KEY}\n`);
    const db = (await cloudDatabases(bad))?.('notes');
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => ok([]));
    expect(await as('a', async () => db?.all('SELECT'))).toEqual([]);
    expect(String(spy.mock.calls[0]?.[0])).toBe('http://data.test/v1/db/notes/sql');
    spy.mockRestore();
  });
});

describe('hostDatabases: the explicit order', () => {
  const sender = process.send;
  afterEach(() => {
    process.send = sender;
    vi.restoreAllMocks();
  });
  const setup = async () => {
    const dir = await tempPackage({ 'package.json': json(PKG), key: `${KEY}\n` });
    const base = { AGENTAGE_EXTENSION_DIR: dir };
    const cloud = {
      AGENTAGE_DATA_URL: 'http://data.test/',
      AGENTAGE_DATA_KEY_FILE: join(dir, 'key'),
    };
    return { base, cloud };
  };
  const viaIpc = () => {
    const send = vi.fn((_msg: unknown, cb?: (err: Error | null) => void) => cb?.(new Error('x')));
    process.send = send as unknown as typeof process.send;
    return send;
  };

  it('uses the cloud client when the data env is set, even with an IPC channel', async () => {
    const { base, cloud } = await setup();
    const send = viaIpc();
    const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => ok([]));
    const db = (await hostDatabases({ ...base, ...cloud }))?.('notes');
    expect(await as('a', async () => db?.all('SELECT'))).toEqual([]);
    expect(spy).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
  });

  it('uses IPC with a channel and no data env', async () => {
    const { base } = await setup();
    const send = viaIpc();
    const db = (await hostDatabases(base))?.('notes');
    await expect(db?.all('SELECT')).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    expect(send).toHaveBeenCalledOnce();
  });

  it('is none with neither, and ctx.db() names the missing data service', async () => {
    const { base } = await setup();
    process.send = undefined;
    expect(await hostDatabases(base)).toBeUndefined();
    expect(() => createContext(BASE).db('notes')).toThrow(
      expect.objectContaining({ message: expect.stringContaining('no data service') })
    );
  });
});

describe('ctx.db(name).admin(reason, { user }) in the cloud', () => {
  it('puts the reason and the user on each call; the handle without them sends neither', async () => {
    const db = ctxOf().db('notes');
    const door = db.admin('ticket 1', { user: 'u_2' });
    reply = () => ok([]);
    expect(door.mode).toBe('own');
    await as('a', () => door.all('SELECT'));
    expect(sent[0]?.headers).toMatchObject({
      'x-agentage-admin-reason': 'ticket 1',
      'x-agentage-admin-user': 'u_2',
    });
    await as('a', () => db.get('SELECT'));
    expect(sent[1]?.headers).not.toHaveProperty('x-agentage-admin-reason');
    expect(sent[1]?.headers).not.toHaveProperty('x-agentage-admin-user');
    // The git remote of an admin handle carries them too.
    const remote = ctxOf().db('tree').admin('ticket 2', { user: 'u_2' }).remote;
    expect(await as('a', () => Promise.resolve(remote?.headers()))).toMatchObject({
      'x-agentage-admin-reason': 'ticket 2',
      'x-agentage-admin-user': 'u_2',
    });
  });

  it('refuses a reason or a user that the service refuses: INVALID, and no request', async () => {
    const db = ctxOf().db('notes');
    for (const [reason, user] of [
      ['ticket \u2014 1', 'u_2'],
      ['', 'u_2'],
      ['x'.repeat(201), 'u_2'],
      ['ticket 1', 'bad user'],
      ['ticket 1', '../etc'],
    ] as const)
      expect(() => db.admin(reason, { user })).toThrow(
        expect.objectContaining({ code: 'INVALID' })
      );
    expect(sent).toEqual([]);
  });

  it('a token with no admin scope gets the answer of the service: FORBIDDEN', async () => {
    reply = () => refuse(fail('FORBIDDEN', 'admin needs a token with the admin scope'));
    const refusal = await refusalOf(
      as('a', () => ctxOf().db('notes').admin('ticket 1', { user: 'u_2' }).all('SELECT'))
    );
    expect(refusal).toMatchObject({ code: 'FORBIDDEN' });
  });
});
