import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runAsCaller } from '../auth/caller-scope.js';
import { hasAuthorizer } from '../database/open-database.js';
import { linkModules } from '../test-support/http.js';
import { AUDIENCE, ORIGIN, startIssuer, type TestIssuer } from '../test-support/issuer.js';
import { json, removeTempPackages, tempDir, tempPackage } from '../test-support/packages.js';
import { callerDatabases, localCallerDatabases } from './caller-databases.js';
import { validateManifest } from '../manifest/read-manifest.js';
import { type DatabaseHandle } from '../database/sqlite-database.js';
import { hostDatabases } from './data-databases.js';
import { serveHost, type ServedHost } from './serve-host.js';

const MANIFEST = {
  name: '@agentage/extension-cdb',
  version: '1.0.0',
  type: 'module',
  engines: { agentage: '^0.18' },
  agentage: {
    id: 'cdb',
    parts: { api: true },
    databases: {
      pg: { type: 'postgres' },
      lite: {},
      repos: { type: 'git' },
      all: { global: true },
    },
  },
};

// One route runs one call of the query: the answer, or the error code.
const API = `export const create = (ctx) => async (req, res, next) => {
  if (req.path !== '/db') return next();
  const { name, op, sql } = req.query;
  try {
    const db = ctx.db(name);
    const data = op === 'git' ? db.git.cwd : await db[op](sql);
    res.json({ success: true, data: data ?? null });
  } catch (err) {
    res.json({ success: false, error: { code: err.code } });
  }
};
`;

const AUTHORIZER = await hasAuthorizer();
// The CI leg on a Node with setAuthorizer sets it: there a missing authorizer fails, never skips.
if (process.env['REQUIRE_SQLITE_AUTHORIZER'] === '1' && !AUTHORIZER)
  throw new Error('REQUIRE_SQLITE_AUTHORIZER=1 but node:sqlite has no setAuthorizer');

const MIGRATION = 'create table notes (id serial primary key, body text not null);\n';

const served: ServedHost[] = [];
let issuer: TestIssuer;
beforeEach(async () => {
  vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  issuer = await startIssuer();
});
afterEach(async () => {
  for (const s of served.splice(0)) (s.server.close(), await s.host.stop());
  await issuer.close();
  await removeTempPackages();
  vi.restoreAllMocks();
});

const start = async () => {
  const dir = await tempPackage({
    'package.json': json(MANIFEST),
    'dist/api/index.js': API,
    'migrations/postgres/pg/001-notes.sql': MIGRATION,
    'migrations/sqlite/lite/001-notes.sql': MIGRATION.replace('serial', 'integer'),
  });
  await linkModules(dir);
  const env = {
    PORT: '0',
    AGENTAGE_EXTENSION_DIR: dir,
    AGENTAGE_HOST_BIND: 'all',
    AGENTAGE_ISSUER: issuer.url,
    AGENTAGE_AUDIENCE: AUDIENCE,
    AGENTAGE_ORIGIN: ORIGIN,
    AGENTAGE_LOCAL_DB_DIR: await tempDir('agentage-db-caller-'),
    AGENTAGE_LOCAL_DB_POSTGRES: 'on',
  };
  const databases = await hostDatabases(env);
  const s = await serveHost(env, { exit: vi.fn(), signals: [], ...(databases && { databases }) });
  served.push(s);
  const { port } = s.server.address() as { port: number };
  const as =
    (sub?: string) =>
    async (name: string, op: string, sql = '') => {
      const headers = sub
        ? { authorization: await issuer.bearer({ scope: 'cdb:write', sub }) }
        : {};
      const q = new URLSearchParams({ name, op, sql });
      const res = await fetch(`http://127.0.0.1:${port}/api/cdb/db?${q}`, { headers });
      return ((await res.json()) as { data?: unknown; error?: { code: string } }) ?? {};
    };
  return { a: as('usr_a'), b: as('usr_b'), dir: env.AGENTAGE_LOCAL_DB_DIR };
};

describe('ctx.db() of a container on a local stack', () => {
  it('serves each user only the rows of that user, in postgres and in SQLite', async () => {
    const { a, b } = await start();
    // A Node with no setAuthorizer opens no SQLite write handle (open-database.ts).
    if (!AUTHORIZER)
      expect(await a('lite', 'all', 'select 1')).toMatchObject({
        error: { code: 'NO_AUTHORIZER' },
      });
    for (const name of AUTHORIZER ? ['pg', 'lite'] : ['pg']) {
      // The migration ran at the first call of each user.
      expect(await a(name, 'run', "insert into notes (body) values ('of A')")).toMatchObject({
        data: { changes: 1 },
      });
      expect(await b(name, 'all', 'select body from notes')).toEqual({ success: true, data: [] });
      expect(await b(name, 'run', "update notes set body = 'x'")).toMatchObject({
        data: { changes: 0 },
      });
      expect(await b(name, 'run', 'delete from notes')).toMatchObject({ data: { changes: 0 } });
      expect(await a(name, 'all', 'select body from notes')).toEqual({
        success: true,
        data: [{ body: 'of A' }],
      });
    }
  }, 30_000);

  it('gives each user a git folder of that user, and a call with no user NO_CALLER', async () => {
    const { a, b, dir } = await start();
    const [ga, gb] = [await a('repos', 'git'), await b('repos', 'git')];
    expect(ga).toEqual({ success: true, data: join(dir, 'usr_a', 'cdb', 'git', 'repos') });
    expect(gb).toEqual({ success: true, data: join(dir, 'usr_b', 'cdb', 'git', 'repos') });
    const provider = (await localCallerDatabases({
      AGENTAGE_EXTENSION_DIR: (await tempPackage({ 'package.json': json(MANIFEST) })) as string,
      AGENTAGE_ISSUER: issuer.url,
      AGENTAGE_LOCAL_DB_DIR: dir,
    }))!;
    await expect(provider('lite').all('select 1')).rejects.toMatchObject({ code: 'NO_CALLER' });
    expect(() => provider('repos').git).toThrow(expect.objectContaining({ code: 'NO_CALLER' }));
    // Postgres is another part's; a global or a shared database is not served, as in the cloud.
    const caller = { sub: 'usr_a', scopes: ['cdb:write'] };
    for (const [name, code] of [
      ['pg', 'UNAVAILABLE'],
      ['all', 'UNDECLARED'],
      ['memory.notes', 'UNDECLARED'],
    ])
      expect(() => runAsCaller(caller, () => provider(name!))).toThrow(
        expect.objectContaining({ code })
      );
  }, 30_000);

  it('opens again after a failed open, and keeps one handle for each user and name', async () => {
    const opens: string[] = [];
    const handle = { all: async () => [{ ok: 1 }] } as unknown as DatabaseHandle;
    const open = vi.fn(async (input: { user?: string }) => {
      opens.push(input.user ?? '');
      if (opens.length === 1) throw new Error('busy');
      return handle;
    });
    const pkg = validateManifest(MANIFEST);
    const db = callerDatabases(pkg, { dir: '/db', ownerDir: '/x', postgres: true, open });
    const a = { sub: 'usr_a', scopes: ['cdb:write'] };
    await expect(runAsCaller(a, () => db('lite').all('select 1'))).rejects.toThrow('busy');
    expect(await runAsCaller(a, () => db('lite').all('select 1'))).toEqual([{ ok: 1 }]);
    await runAsCaller(a, () => db('lite').all('select 1'));
    await runAsCaller({ ...a, sub: 'usr_b' }, () => db('lite').all('select 1'));
    expect(opens).toEqual(['usr_a', 'usr_a', 'usr_b']);
  });

  it('a global sqlite database of a system extension is one _global file, with or without a caller', async () => {
    const places: { user?: string; global?: boolean }[] = [];
    const handle = { all: async () => [{ ok: 1 }] } as unknown as DatabaseHandle;
    const open = vi.fn(async (input: { user?: string; global?: boolean }) => {
      places.push({ user: input.user, global: input.global });
      return handle;
    });
    const input = { dir: '/db', ownerDir: '/x', postgres: true, open };
    const system = { ...MANIFEST, agentage: { ...MANIFEST.agentage, system: true } };
    const db = callerDatabases(validateManifest(system), input);
    expect(await db('all').all('select 1')).toEqual([{ ok: 1 }]);
    const a = { sub: 'usr_a', scopes: ['cdb:write'] };
    expect(await runAsCaller(a, () => db('all').all('select 1'))).toEqual([{ ok: 1 }]);
    expect(places).toEqual([{ user: undefined, global: true }]);
    await expect(db('lite').all('select 1')).rejects.toMatchObject({ code: 'NO_CALLER' });
  });

  it('never starts beside the data service env or an https issuer', async () => {
    const base = { AGENTAGE_LOCAL_DB_DIR: '/data/db', AGENTAGE_ISSUER: 'http://issuer:8080' };
    await expect(
      localCallerDatabases({ ...base, AGENTAGE_DATA_URL: 'http://data:8080' })
    ).rejects.toThrow('never set together');
    await expect(
      localCallerDatabases({ ...base, AGENTAGE_ISSUER: 'https://auth.agentage.io' })
    ).rejects.toThrow('http dev issuer');
    await expect(localCallerDatabases({ ...base, AGENTAGE_LOCAL_DB_DIR: 'db' })).rejects.toThrow(
      'absolute'
    );
    expect(await localCallerDatabases({ AGENTAGE_ISSUER: 'https://auth.agentage.io' })).toBe(
      undefined
    );
  });
});
