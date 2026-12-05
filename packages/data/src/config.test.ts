import { describe, expect, it } from 'vitest';
import { configFromEnv } from './config.js';
import { parseDataFile } from './data-file.js';
import { DATA_FILE, ISSUER, TOKEN_ENV } from './test-support/fixture.js';

describe('configFromEnv', () => {
  it('takes port 8080, the data folder and the key folders the estate mounts', () => {
    const keys = { keysDir: '/run/secrets/callers', migrateKeysDir: '/run/secrets/migrate' };
    expect(configFromEnv({ ...TOKEN_ENV, AGENTAGE_DATA_FILE: '/d.json' })).toMatchObject({
      port: 8080,
      dataDir: '/data',
      ...keys,
      sqlite: { processes: 6, heapMb: 64, fileBytes: 2 ** 30 },
    });
    const bad = {
      ...TOKEN_ENV,
      AGENTAGE_DATA_FILE: '/d.json',
      AGENTAGE_DATA_SQLITE_PROCESSES: '0',
    };
    expect(() => configFromEnv(bad)).toThrow(/AGENTAGE_DATA_SQLITE_PROCESSES/);
  });

  it('refuses a missing file setting, a relative path and a bad port, naming each', () => {
    expect(() => configFromEnv({})).toThrow(/AGENTAGE_DATA_FILE/);
    const bad = { AGENTAGE_DATA_FILE: 'd.json', PORT: '70000' };
    expect(() => configFromEnv(bad)).toThrow(/PORT: .*AGENTAGE_DATA_FILE: an absolute path/);
  });

  it('refuses an empty or text PORT', () => {
    const base = { ...TOKEN_ENV, AGENTAGE_DATA_FILE: '/d.json' };
    for (const PORT of ['', 'abc', '80a', '-1'])
      expect(() => configFromEnv({ ...base, PORT })).toThrow(/PORT/);
    expect(configFromEnv({ ...base, PORT: '0' }).port).toBe(0);
  });

  it('takes an https issuer origin only: no http, no path, no trailing slash', () => {
    const base = { ...TOKEN_ENV, AGENTAGE_DATA_FILE: '/d.json' };
    const bad = ['http://auth.example.org', 'http://127.0.0.1:9', `${ISSUER}/`, `${ISSUER}/x`];
    for (const AGENTAGE_ISSUER of bad)
      expect(() => configFromEnv({ ...base, AGENTAGE_ISSUER })).toThrow(/AGENTAGE_ISSUER/);
    expect(configFromEnv(base).issuer).toBe(ISSUER);
  });
});

const parse = (file: unknown) => parseDataFile(JSON.stringify(file), '/x/data.json');
const one = (service: unknown) => ({ host: 'h', services: { a: service } });

describe('parseDataFile', () => {
  it('reads the services, their databases, uses and system grant', () => {
    const { services } = parse(DATA_FILE);
    expect(services['notes']).toMatchObject({ ext: 'notes', system: true });
    expect(services['tasks']).toMatchObject({ system: false, databases: {} });
    expect(services['tasks']?.uses.databases).toEqual(['notes.lite']);
    expect(() => parseDataFile('{', '/x/data.json')).toThrow('/x/data.json is not JSON');
  });

  it.each([
    ['an unknown key', { ...DATA_FILE, extra: 1 }],
    ['a service name that is a path', { host: 'h', services: { '../a': { ext: 'a' } } }],
    ['a reserved extension id', one({ ext: 'auth' })],
    ['a bad database name', one({ ext: 'a', databases: { A: {} } })],
    ['an unknown database key', one({ ext: 'a', databases: { d: { x: 1 } } })],
    ['a bad use', one({ ext: 'a', uses: { databases: ['x'] } })],
    ['one extension twice', { host: 'h', services: { a: { ext: 'p' }, b: { ext: 'p' } } }],
  ])('refuses %s', (_name, file) => {
    expect(() => parse(file)).toThrow(/^\/x\/data\.json refused: /);
  });
});
