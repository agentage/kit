import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createLog, startOn } from '@agentage/extension/internal';
import { dataApp } from './app.js';
import { configFromEnv } from './config.js';
import { parseDataFile } from './data-file.js';
import { loadKeys, SERVICE_HEADER } from './keys.js';
import { type PgDatabases } from './pg-databases.js';
import { fileLogins, LOGIN_TTL_MS, loginCache, MISSING_TTL_MS, type PgLogin } from './pg-logins.js';
import { fixtureDir, KEYS } from './test-support/fixture.js';
import { PG_DATA_FILE } from './test-support/pg-server.js';
import { keys } from './test-support/tokens.js';

const log = createLog({ extension: 'data', part: 'test', version: '0.0.0' });

const secrets = (owner: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'pg-logins-'));
  for (const sub of ['owner', 'app']) mkdirSync(join(dir, sub));
  writeFileSync(join(dir, 'owner', 'notes'), owner);
  writeFileSync(join(dir, 'app', 'notes'), 'a');
  writeFileSync(join(dir, 'guard'), 'g');
  return dir;
};

describe('postgres logins', () => {
  it('builds the three logins and the role names; an owner URL with a query is refused', async () => {
    const login = await fileLogins(secrets('postgres://h__s:o@db:5432/h__s'))('notes');
    expect(login.roles).toEqual({ owner: 'h__s', app: 'h__s__a', admin: 'h__s__x' });
    expect(login.appUrl).toBe('postgres://h__s__a:a@db:5432/h__s');
    for (const bad of ['postgres://h__s:o@db/h?host=evil', 'postgres://h__s:o@db/h#x'])
      await expect(fileLogins(secrets(bad))('notes')).rejects.toThrow(/no query/);
  });

  it('keeps a missing secret 5 s, a read one 5 min, and names a changed one', async () => {
    let [clock, reads, url] = [0, 0, 'a'];
    const changed: string[] = [];
    const logins = async (): Promise<PgLogin> => {
      reads++;
      if (!url) throw new Error('missing');
      return {
        appUrl: url,
        controlUrl: 'c',
        ownerUrl: 'o',
        roles: { owner: 'o', app: 'a', admin: 'x' },
      };
    };
    const cache = loginCache({ logins, log, changed: (s) => changed.push(s) }, () => clock);
    await cache.load('notes');
    url = 'b';
    clock += LOGIN_TTL_MS - 1;
    expect((await cache.load('notes')).appUrl).toBe('a');
    clock += 1;
    expect((await cache.load('notes')).appUrl).toBe('b');
    expect(changed).toEqual(['notes']);
    [url, clock] = ['', clock + LOGIN_TTL_MS];
    for (let i = 0; i < 5; i++) await expect(cache.load('notes')).rejects.toThrow(/cannot be read/);
    clock += MISSING_TTL_MS;
    await expect(cache.load('notes')).rejects.toThrow(/cannot be read/);
    expect(reads).toBe(4);
  });

  it('the postgres migrate route is off unless set on: not mounted, nothing runs', async () => {
    const { env } = fixtureDir(PG_DATA_FILE);
    const config = configFromEnv(env);
    expect([
      config.pgMigrate,
      configFromEnv({ ...env, AGENTAGE_DATA_PG_MIGRATE: 'on' }).pgMigrate,
    ]).toEqual([false, true]);
    const file = parseDataFile(JSON.stringify(PG_DATA_FILE), 'data.json');
    const ran: unknown[] = [];
    const postgres = {
      migrate: (...a: unknown[]) => ran.push(a),
      degraded: () => false,
    } as unknown as PgDatabases;
    const parts = { config, file, ring: await loadKeys(file, config), log };
    const server = await startOn(dataApp(parts, { keys, postgres }));
    const headers = { 'content-type': 'application/json', [SERVICE_HEADER]: KEYS.notes.migrate };
    const res = await server.fetch('/v1/migrate/pg', {
      method: 'POST',
      headers,
      body: '{"files":[]}',
    });
    await server.close();
    expect([res.status, ran]).toEqual([404, []]);
  });
});
