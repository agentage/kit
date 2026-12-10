import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const KEYS = {
  notes: { service: 'a'.repeat(64), migrate: 'b'.repeat(64) },
  tasks: { service: 'c'.repeat(64), migrate: 'd'.repeat(64) },
};

export const DATA_FILE = {
  host: 'test',
  services: {
    notes: {
      ext: 'notes',
      databases: {
        lite: { share: 'read' },
        glob: { global: true },
        pg: { type: 'postgres' },
        files: { type: 'git' },
        gglob: { type: 'git', global: true },
      },
      system: true,
    },
    tasks: { ext: 'tasks', databases: { lite: {} }, uses: { databases: ['notes.lite'] } },
  },
};

export const [ISSUER, AUDIENCE] = ['https://auth.example.org', '*.example.org'];
export const TOKEN_ENV = { AGENTAGE_ISSUER: ISSUER, AGENTAGE_AUDIENCE: AUDIENCE };

// data.json and the two key folders, as the estate mounts them.
export const fixtureDir = (file: unknown = DATA_FILE, keys = KEYS) => {
  const dir = mkdtempSync(join(tmpdir(), 'data-'));
  writeFileSync(join(dir, 'data.json'), JSON.stringify(file));
  for (const kind of ['service', 'migrate'] as const) {
    mkdirSync(join(dir, kind));
    for (const [name, k] of Object.entries(keys))
      writeFileSync(join(dir, kind, name), `${k[kind]}\n`);
  }
  const [service, migrate] = [join(dir, 'service'), join(dir, 'migrate')];
  mkdirSync(join(dir, 'data'));
  const env = {
    AGENTAGE_DATA_FILE: join(dir, 'data.json'),
    AGENTAGE_DATA_DIR: join(dir, 'data'),
    AGENTAGE_DATA_KEYS_DIR: service,
    // The ops socket of this service only: test files run side by side, and the built entry listens on it.
    AGENTAGE_DATA_OPS_SOCKET: join(dir, 'ops.sock'),
    ...TOKEN_ENV,
  };
  return { dir, env: { ...env, AGENTAGE_DATA_MIGRATE_KEYS_DIR: migrate } };
};
