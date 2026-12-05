import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startOn, type TestServer } from '@agentage/extension/internal';
import { HealthSchema } from '@agentage/extension/contracts';
import { dataApp, dataLog } from './app.js';
import { configFromEnv } from './config.js';
import { parseDataFile } from './data-file.js';
import { loadKeys, SERVICE_HEADER } from './keys.js';
import { DATA_FILE, fixtureDir, KEYS } from './test-support/fixture.js';
import { forgedKey, keys, token } from './test-support/tokens.js';

let server: TestServer;

beforeAll(async () => {
  const config = configFromEnv({ ...fixtureDir().env, VERSION: '0.1.0' });
  const file = parseDataFile(JSON.stringify(DATA_FILE), 'data.json');
  const ring = await loadKeys(file, config);
  server = await startOn(dataApp({ config, file, ring, log: dataLog('0.1.0') }, { keys }));
});
afterAll(() => server.close());

type Body = { error: Record<string, string> };
const call = async (key: string | undefined, authorization?: string) => {
  const headers = { origin: 'https://evil.example', ...(authorization && { authorization }) };
  const res = await server.fetch('/v1/db/nope/sql', {
    method: 'POST',
    body: JSON.stringify({ op: 'get', sql: 'select 1' }),
    headers: {
      ...headers,
      'content-type': 'application/json',
      ...(key !== undefined && { [SERVICE_HEADER]: key }),
    },
  });
  return { res, ...((await res.json()) as Body) };
};

describe('the data service', () => {
  it('answers the kit health envelope, no-store', async () => {
    const res = await server.fetch('/health');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = HealthSchema.parse(await res.json());
    expect(body.data).toMatchObject({ status: 'ok', extension: 'data', version: '0.1.0' });
  });

  it('takes the extension from the key and the user from the token, then looks up the name', async () => {
    const { res, error } = await call(KEYS.notes.service, await token());
    expect([res.status, error['code']]).toEqual([404, 'UNDECLARED']);
    expect(error['message']).toBe('database nope: notes declares no such sqlite database');
  });

  it('D1: no key, a wrong key, a migrate key: one 401 before any token check', async () => {
    for (const key of [undefined, 'f'.repeat(64), KEYS.notes.migrate]) {
      const { res, error } = await call(key, await token({ scope: 'tasks:write' }));
      expect([res.status, error['message']]).toEqual([401, 'Needs a service key']);
      expect(error['agcid']).toMatch(/^[0-9a-f]{32}$/);
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
    }
  });

  it('D2: a token of another extension on this key is 403', async () => {
    const { res, error } = await call(KEYS.notes.service, await token({ scope: 'tasks:write' }));
    expect([res.status, error['message']]).toEqual([403, 'Needs one scope of notes']);
    const tasks = await call(KEYS.tasks.service, await token({ scope: 'tasks:read' }));
    expect(tasks.error['message']).toMatch(/tasks declares no such/);
  });

  it('D3, D4: a PAT, an opaque PAT, a session JWT, a 301 s token, a forged key: 401', async () => {
    const jwtPat = await token({ jti: 'tok_0123456789abcdef0123', scope: 'notes:write' });
    const session = (await token({}, { typ: 'JWT' })).replace('aga_', '');
    const cases = [
      jwtPat,
      'Bearer aga_3f9c2b7e8d1a4c6f0b5e9d2a7c4f1e8b',
      session,
      await token({}, { life: 301 }),
      await token({}, { key: forgedKey }),
    ];
    for (const authorization of cases)
      expect((await call(KEYS.notes.service, authorization)).res.status).toBe(401);
  });
});
