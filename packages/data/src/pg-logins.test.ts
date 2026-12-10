import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createLog, type Log, startOn } from '@agentage/extension/internal';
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

const secrets = (owner: string, admin?: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'pg-logins-'));
  for (const sub of ['owner', 'app']) mkdirSync(join(dir, sub));
  writeFileSync(join(dir, 'owner', 'notes'), owner);
  writeFileSync(join(dir, 'app', 'notes'), 'a');
  writeFileSync(join(dir, 'guard'), 'g');
  if (admin !== undefined) {
    mkdirSync(join(dir, 'admin'));
    writeFileSync(join(dir, 'admin', 'notes'), admin);
  }
  return dir;
};

describe('postgres logins', () => {
  it('builds the three logins and the role names; an owner URL with a query is refused', async () => {
    const login = await fileLogins(secrets('postgres://h__s:o@db:5432/h__s'))('notes');
    expect(login.roles).toEqual({ owner: 'h__s', app: 'h__s__a', admin: 'h__s__x' });
    expect(login.appUrl).toBe('postgres://h__s__a:a@db:5432/h__s');
    // The admin login comes with its password file only: absent or empty, the admin door stays closed.
    expect(login.adminUrl).toBeUndefined();
    expect(
      await fileLogins(secrets('postgres://h__s:o@db:5432/h__s', ''))('notes')
    ).not.toHaveProperty('adminUrl');
    const admin = await fileLogins(secrets('postgres://h__s:o@db:5432/h__s', 'x'))('notes');
    expect(admin.adminUrl).toBe('postgres://h__s__x:x@db:5432/h__s');
    for (const bad of ['postgres://h__s:o@db/h?host=evil', 'postgres://h__s:o@db/h#x'])
      await expect(fileLogins(secrets(bad))('notes')).rejects.toThrow(/no query/);
  });

  it('an admin file that cannot be read keeps the door closed and logs the error', async () => {
    const dir = secrets('postgres://h__s:o@db:5432/h__s', 'x');
    chmodSync(join(dir, 'admin', 'notes'), 0o000);
    const log = { error: vi.fn() } as unknown as Log;
    const login = await fileLogins(dir, log)('notes');
    expect(login).not.toHaveProperty('adminUrl');
    expect(log.error).toHaveBeenCalledOnce();
    expect(vi.mocked(log.error).mock.calls[0]?.[1]).toEqual({ store: 'data-postgres-logins' });
    // With no log to tell, the read fails: the login is not guessed.
    await expect(fileLogins(dir)('notes')).rejects.toThrow();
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

  it('the postgres migrate route is on unless set off: then it is not mounted, nothing runs', async () => {
    const { env } = fixtureDir(PG_DATA_FILE);
    const config = configFromEnv({ ...env, AGENTAGE_DATA_PG_MIGRATE: 'off' });
    expect([config.pgMigrate, configFromEnv(env).pgMigrate]).toEqual([false, true]);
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
