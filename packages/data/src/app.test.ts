import { type AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeNow } from '@agentage/extension/internal';
import { HealthSchema } from '@agentage/extension/contracts';
import { SERVICE_HEADER } from './keys.js';
import { startData } from './app.js';
import { fixtureDir, KEYS } from './test-support/fixture.js';

let url = '';
let stop = async () => {};

beforeAll(async () => {
  const server = await startData({ ...fixtureDir().env, PORT: '0', VERSION: '0.1.0' });
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  stop = () => closeNow(server);
});
afterAll(() => stop());

type Body = { data: Record<string, unknown>; error: Record<string, string> };
const body = async (res: Response) => (await res.json()) as Body;

const caller = (key?: string) =>
  fetch(`${url}/v1/caller`, {
    headers: {
      origin: 'https://evil.example',
      ...(key !== undefined && { [SERVICE_HEADER]: key }),
    },
  });

describe('the data service', () => {
  it('answers the kit health envelope, no-store', async () => {
    const res = await fetch(`${url}/health`);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = HealthSchema.parse(await res.json());
    expect(body.data).toMatchObject({ status: 'ok', extension: 'data', version: '0.1.0' });
  });

  it('names the calling service from its key, never from anything else', async () => {
    const tasks = { host: 'test', service: 'tasks', ext: 'tasks' };
    expect(await (await caller(KEYS.tasks.service)).json()).toEqual({ success: true, data: tasks });
    expect((await body(await caller(KEYS.notes.service))).data['ext']).toBe('notes');
  });

  it('refuses no key, a wrong key and a migrate key with one 401, helmet on, no CORS', async () => {
    for (const key of [undefined, 'f'.repeat(64), KEYS.notes.migrate]) {
      const res = await caller(key);
      expect(res.status).toBe(401);
      const { error } = await body(res);
      expect(error).toMatchObject({ code: 'UNAUTHORIZED', message: 'Needs a service key' });
      expect(error['agcid']).toMatch(/^[0-9a-f]{32}$/);
      expect(res.headers.get('x-content-type-options')).toBe('nosniff');
      expect(res.headers.get('access-control-allow-origin')).toBeNull();
    }
  });
});
