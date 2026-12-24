import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  agcidMiddleware,
  cloudDatabases,
  createLog,
  runAsCaller,
} from '@agentage/extension/internal';
import { KEYS } from './test-support/fixture.js';
import { as, seed, SQLITE_TESTS, sqlServer } from './test-support/sql-server.js';

// The request id of a part request, from the real client to the log rows of the real data app.
const AGCID = '0193c0de0000700080000000000000aa';
const MANIFEST = {
  name: '@agentage/extension-notes',
  version: '0.1.0',
  engines: { agentage: '^0.26.0' },
  agentage: { id: 'notes', parts: { api: true }, databases: { lite: {}, files: { type: 'git' } } },
};
const rows: string[] = [];
const log = createLog(
  { extension: 'data', part: 'api', version: '0.1.0' },
  (line) => void rows.push(line)
);
let up: Awaited<ReturnType<typeof sqlServer>>;
let provider: NonNullable<Awaited<ReturnType<typeof cloudDatabases>>>;
let bearer = '';

// Runs fn as the handler of a part request that came with this id.
const inRequest = <T>(agcid: string, fn: () => Promise<T>): Promise<T> => {
  const req = { get: (name: string) => ({ agcid })[name], path: '/' };
  const res = { locals: {}, setHeader: () => undefined };
  const user = { sub: 'user-a', scopes: ['notes:write'] };
  return new Promise((resolve, reject) => {
    const next = () => void runAsCaller(user, fn, bearer).then(resolve, reject);
    void agcidMiddleware(req as never, res as never, next);
  });
};
const idsOf = () => rows.map((row) => (JSON.parse(row) as { agcid: string | null }).agcid);

beforeAll(async () => {
  if (!SQLITE_TESTS) return;
  up = await sqlServer({ log });
  seed(up.dataDir, 'user-a');
  bearer = await as('user-a');
  const dir = await mkdtemp(join(tmpdir(), 'contract-agcid-'));
  await writeFile(join(dir, 'package.json'), JSON.stringify(MANIFEST));
  await writeFile(join(dir, 'key'), KEYS.notes.service);
  const env = { AGENTAGE_EXTENSION_DIR: dir, AGENTAGE_DATA_URL: up.server.url };
  const made = await cloudDatabases({ ...env, AGENTAGE_DATA_KEY_FILE: join(dir, 'key') });
  if (!made) throw new Error('no provider');
  provider = made;
});
beforeEach(() => void (rows.length = 0));
afterAll(() => up?.close());

describe.runIf(SQLITE_TESTS)('the request id of ctx.db() in the logs of the data service', () => {
  it('a SQL call: the row of the service has the id of the part request', async () => {
    await inRequest(AGCID, () => provider('lite').all('SELECT 1 AS one'));
    await expect.poll(idsOf).toEqual([AGCID]);
  });

  it('the headers of a git remote carry the id too', async () => {
    const headers = await inRequest(AGCID, async () => provider('files').remote?.headers());
    expect(headers).toMatchObject({ agcid: AGCID });
  });
});
