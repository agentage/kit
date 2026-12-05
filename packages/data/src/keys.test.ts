import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import express from 'express';
import { describe, expect, it } from 'vitest';
import { errorHandler, startOn } from '@agentage/extension/internal';
import { parseDataFile } from './data-file.js';
import { keyOf, loadKeys, matchKey, requireKey, SERVICE_HEADER } from './keys.js';
import { dataLog } from './app.js';
import { DATA_FILE, fixtureDir, KEYS } from './test-support/fixture.js';

const file = parseDataFile(JSON.stringify(DATA_FILE), 'data.json');
const dirsOf = (dir: string) => ({ keysDir: `${dir}/service`, migrateKeysDir: `${dir}/migrate` });

describe('loadKeys', () => {
  it('refuses a missing, a short and a repeated key', async () => {
    const services = { ...DATA_FILE.services, none: { ext: 'none' } };
    const more = parseDataFile(JSON.stringify({ ...DATA_FILE, services }), 'data.json');
    const missing = loadKeys(more, dirsOf(fixtureDir().dir));
    await expect(missing).rejects.toThrow(/the service key of none is missing/);
    const { dir } = fixtureDir();
    writeFileSync(join(dir, 'migrate', 'notes'), 'abc');
    await expect(loadKeys(file, dirsOf(dir))).rejects.toThrow(/migrate key of notes is not 32/);
    const same = { ...KEYS, tasks: { service: KEYS.notes.migrate, migrate: 'e'.repeat(64) } };
    const twice = loadKeys(file, dirsOf(fixtureDir(DATA_FILE, same).dir));
    await expect(twice).rejects.toThrow('two data keys are the same');
  });

  it('names the service, its extension and the key kind; nothing for a wrong key', async () => {
    const ring = await loadKeys(file, dirsOf(fixtureDir().dir));
    const tasks = { service: 'tasks', ext: 'tasks', kind: 'service' };
    expect(matchKey(ring, KEYS.tasks.service)).toEqual(tasks);
    expect(matchKey(ring, KEYS.notes.migrate)?.kind).toBe('migrate');
    for (const sent of [undefined, '', 'f'.repeat(64), `${KEYS.notes.service} `])
      expect(matchKey(ring, sent)).toBeUndefined();
  });

  it('lets only a migrate key through a migrate route, with one answer for the rest', async () => {
    const ring = await loadKeys(file, dirsOf(fixtureDir().dir));
    const app = express();
    app.post('/m', requireKey(ring, 'migrate'), (_req, res) => void res.json(keyOf(res)));
    app.use(errorHandler(dataLog('0.0.0')));
    const server = await startOn(app);
    const call = async (key?: string) => {
      const headers = key ? { [SERVICE_HEADER]: key } : undefined;
      const res = await server.fetch('/m', { method: 'POST', headers });
      return [res.status, await res.json()] as [number, { error?: { message: string } }];
    };
    expect(await call(KEYS.notes.migrate)).toMatchObject([200, { service: 'notes' }]);
    for (const key of [KEYS.notes.service, 'x', undefined])
      expect(await call(key)).toMatchObject([401, { error: { message: 'Needs a migrate key' } }]);
    await server.close();
  });
});
