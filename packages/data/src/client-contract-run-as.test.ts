import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  actorClient,
  actorTokens,
  cloudDatabases,
  runAsCaller,
  runAsOf,
  SharedError,
} from '@agentage/extension/internal';
import { validateManifest } from '@agentage/extension/tool';
import { KEYS } from './test-support/fixture.js';
import { as, seed, SQLITE_TESTS, sqlServer } from './test-support/sql-server.js';
import { token } from './test-support/tokens.js';

// ctx.runAs against the real data service: a fake of the auth actor routes signs real exchange-shaped tokens.
const MANIFEST = {
  name: '@agentage/extension-notes',
  version: '0.1.0',
  engines: { agentage: '^0.26.0' },
  agentage: {
    id: 'notes',
    parts: { api: true, worker: true },
    databases: { lite: {} },
    system: { scopes: ['notes:read', 'notes:write'], parts: ['worker'] },
  },
};
const [A, B] = ['user-a', 'user-b'];
const grants = new Map<string, string[]>();
const mints: string[] = [];
let clock = 0;
let up: Awaited<ReturnType<typeof sqlServer>>;
let provider: NonNullable<Awaited<ReturnType<typeof cloudDatabases>>>;
let runAs: ReturnType<typeof runAsOf>['runAs'];

const refuse = (code: string) =>
  Response.json({ success: false, error: { code, message: code } }, { status: 403 });
const fakeAuth: typeof fetch = async (_url, init) => {
  const body = JSON.parse(String(init?.body)) as Record<string, string>;
  const [user, scope] = [body['user'] ?? '', `notes:${body['access']}`];
  if (!(grants.get(user) ?? []).includes(scope)) return refuse('consent_needed');
  mints.push(user);
  const act = { sub: 'ext:notes', run: body['run'] };
  const bearer = await token({ sub: user, scope, via: 'actor', act });
  const data = { token: bearer.slice('Bearer '.length), extension: 'notes', scopes: [scope] };
  return Response.json({ success: true, data }, { status: 201 });
};
const lite = () => provider('lite');
const job = { run: 'nightly' };
const code = (work: Promise<unknown>) =>
  work.then(
    () => 'none',
    (e: unknown) => (e instanceof SharedError ? e.code : e)
  );
const bodies = (sub: string) =>
  runAs(sub, job, async () =>
    (await lite().all<{ body: string }>('SELECT body FROM t')).map((r) => r.body)
  );

beforeAll(async () => {
  if (!SQLITE_TESTS) return;
  up = await sqlServer();
  for (const sub of [A, B]) seed(up.dataDir, sub);
  const dir = await mkdtemp(join(tmpdir(), 'run-as-'));
  await writeFile(join(dir, 'package.json'), JSON.stringify(MANIFEST));
  await writeFile(join(dir, 'key'), KEYS.notes.service);
  const env = { AGENTAGE_EXTENSION_DIR: dir, AGENTAGE_DATA_URL: up.server.url };
  provider = (await cloudDatabases({ ...env, AGENTAGE_DATA_KEY_FILE: join(dir, 'key') }))!;
  const now = () => Date.now() + clock;
  const client = actorClient({
    issuer: 'http://auth.test',
    ext: 'notes',
    key: 'e'.repeat(64),
    fetch: fakeAuth,
    now,
  });
  const tokens = actorTokens(client, now);
  runAs = runAsOf(validateManifest(MANIFEST), 'worker', async () => ({ client, tokens })).runAs;
  const asB = await as(B);
  await runAsCaller(
    { sub: B, scopes: ['notes:write'] },
    () => lite().run("INSERT INTO t (body) VALUES ('b1')"),
    asB
  );
});
afterAll(() => up?.close());
beforeEach(() => {
  grants.set(A, ['notes:read', 'notes:write']);
  grants.set(B, ['notes:read', 'notes:write']);
  mints.length = 0;
  clock += 400_000;
});

describe.runIf(SQLITE_TESTS)('ctx.runAs against the real data service', () => {
  it('runAs(A) writes and reads only the rows of A, never those of B', async () => {
    await runAs(A, job, () => lite().run("INSERT INTO t (body) VALUES ('a1')"));
    expect(await bodies(A)).toEqual(['a1']);
    expect(await bodies(B)).toEqual(['b1']);
  });

  it('no grant is CONSENT_NEEDED; with no runAs a database of users is NO_CALLER', async () => {
    grants.delete(A);
    expect(await code(bodies(A))).toBe('CONSENT_NEEDED');
    expect(await code(lite().all('SELECT body FROM t'))).toBe('NO_CALLER');
    expect(mints).toEqual([]);
  });

  it('renews with no call from fn; a revoke shows at the first call after the held token ends', async () => {
    const seen = await runAs(A, job, async () => {
      const read = () => code(lite().all('SELECT body FROM t'));
      const out = [await read()];
      clock += 181_000;
      out.push(await read());
      grants.delete(A);
      out.push(await read());
      clock += 181_000;
      out.push(await read(), await read());
      return out;
    });
    expect(seen).toEqual(['none', 'none', 'none', 'CONSENT_NEEDED', 'CONSENT_NEEDED']);
    expect(mints).toEqual([A, A]);
  });

  it('two runs at the same time never mix their users', async () => {
    const write = (sub: string, n: number) =>
      runAs(sub, job, async () => {
        await new Promise((done) => setTimeout(done, n % 3));
        await lite().run('INSERT INTO t (body) VALUES (?)', [`${sub}-${n}`]);
      });
    await Promise.all([1, 2, 3, 4, 5, 6].map((n) => write(n % 2 ? A : B, n)));
    const [a, b] = [await bodies(A), await bodies(B)];
    expect(a.filter((x) => x.startsWith('user')).sort()).toEqual([
      'user-a-1',
      'user-a-3',
      'user-a-5',
    ]);
    expect(b.filter((x) => x.startsWith('user')).sort()).toEqual([
      'user-b-2',
      'user-b-4',
      'user-b-6',
    ]);
  });
});
