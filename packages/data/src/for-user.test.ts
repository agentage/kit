import { request } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLog, type TestServer } from '@agentage/extension/internal';
import { KEYS } from './test-support/fixture.js';
import { as, seed, SQLITE_TESTS, sqlOn, sqlServer } from './test-support/sql-server.js';

let [server, stop] = [{} as TestServer, async () => {}];
const lines: string[] = [];
const sql = sqlOn(() => server);
const ALL = { op: 'all', sql: 'SELECT body FROM t ORDER BY id' };
const put = (body: string) => ({
  op: 'run',
  sql: 'INSERT INTO t (body) VALUES (?)',
  params: [body],
});
const forUser = (sub: string) => ({ 'x-agentage-for-user': sub });
const systemRows = () =>
  lines
    .map((l) => JSON.parse(l) as Record<string, unknown>)
    .filter((l) => l['msg'] === 'data.system');

// Two header lines of one name, as a raw HTTP client sends them (fetch joins them first).
const twoHeaders = (subs: string[]) =>
  new Promise<number>((resolve, reject) => {
    const headers = {
      'content-type': 'application/json',
      'x-agentage-service': KEYS.notes.service,
    };
    const req = request(`${server.url}/v1/db/lite/sql`, {
      method: 'POST',
      headers: { ...headers, 'x-agentage-for-user': subs },
    });
    req.on('response', (res) => (res.resume(), resolve(res.statusCode ?? 0)));
    req.on('error', reject);
    req.end(JSON.stringify(ALL));
  });

beforeAll(async () => {
  const log = createLog({ extension: 'data', part: 'api', version: '0.1.0' }, (l) => {
    lines.push(l);
  });
  const up = await sqlServer({ log });
  [server, stop] = [up.server, up.close];
  for (const sub of ['user-1', 'user-2']) seed(up.dataDir, sub);
  expect((await sql(await as('user-1'), 'lite', put('one'))).status).toBe(200);
  expect((await sql(await as('user-2'), 'lite', put('two'))).status).toBe(200);
});
beforeEach(() => void (lines.length = 0));
afterAll(() => stop());

describe.runIf(SQLITE_TESTS)('the system door: x-agentage-for-user on sqlite', () => {
  it('D8: with the grant, the rows of that user only, and one data.system row with no SQL text', async () => {
    expect((await sql('', 'lite', ALL, forUser('user-1'))).data).toEqual([{ body: 'one' }]);
    expect(systemRows()).toHaveLength(1);
    expect(systemRows()[0]).toMatchObject({
      fields: { extension: 'notes', database: 'lite', sub: 'user-1', op: 'all', count: 1 },
    });
    expect(JSON.stringify(systemRows())).not.toMatch(/SELECT|one/);
    expect((await sql('', 'lite', put('one-b'), forUser('user-1'))).status).toBe(200);
    expect((await sql(await as('user-2'), 'lite', ALL)).data).toEqual([{ body: 'two' }]);
    expect((await sql('', 'lite', ALL, forUser('user-2'))).data).toEqual([{ body: 'two' }]);
    expect(systemRows().map((r) => (r['fields'] as { count: number }).count)).toEqual([1, 2, 3]);
  });

  it('D7: an extension with no grant gets 403 with the header and 401 with no header', async () => {
    const tasks = KEYS.tasks;
    expect((await sql('', 'lite', ALL, forUser('user-1'), tasks)).status).toBe(403);
    expect((await sql('', 'lite', ALL, {}, tasks)).status).toBe(401);
    expect(systemRows()).toEqual([]);
  });

  it('refuses a user token, the admin headers, a global database and each bad sub with 403', async () => {
    const token = await as('user-2');
    expect((await sql(token, 'lite', ALL, forUser('user-1'))).status).toBe(403);
    const admin = { 'x-agentage-admin-reason': 'r', 'x-agentage-admin-user': 'user-1' };
    expect((await sql('', 'lite', ALL, { ...forUser('user-1'), ...admin })).status).toBe(403);
    expect((await sql('', 'glob', ALL, forUser('user-1'))).status).toBe(403);
    for (const sub of ['', ' ', '_global', '_migrations', '..', '../user-2', 'a/b', 'x'.repeat(65)])
      expect((await sql('', 'lite', ALL, forUser(sub))).status).toBe(403);
    expect((await sql('', 'lite', ALL, forUser('user-1, user-2'))).status).toBe(403);
    expect(await twoHeaders(['user-1', 'user-2'])).toBe(403);
    expect(systemRows()).toEqual([]);
  });
});
