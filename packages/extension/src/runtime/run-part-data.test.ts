import { writeFile } from 'node:fs/promises';
import { type Server } from 'node:http';
import { type AddressInfo } from 'node:net';
import { join } from 'node:path';
import { Router } from 'express';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runAsCaller } from '../auth/caller-scope.js';
import { type Database } from '../shared/shared.types.js';
import { API_MANIFEST, json, tempPackage } from '../test-support/packages.js';
import { runPart } from './run-part.js';

type Db = (name: string) => Database;
let server: Server | undefined;
beforeEach(() => void vi.spyOn(process.stderr, 'write').mockImplementation(() => true));
afterEach(() => {
  server?.close();
  vi.restoreAllMocks();
});

const BASE_ENV = {
  PORT: '0',
  AGENTAGE_ORIGIN: 'https://probe.next.agentage.io',
  AGENTAGE_ISSUER: 'https://127.0.0.1:9',
  AGENTAGE_AUDIENCE: '*.agentage.io',
};
const agentage = {
  ...API_MANIFEST.agentage,
  parts: { api: true, ui: true },
  databases: { notes: {} },
};

const setup = async () => {
  const dir = await tempPackage({
    'package.json': json({ ...API_MANIFEST, agentage }),
    key: `${'ab'.repeat(16)}\n`,
    'dist/ui/probe.js': 'export {};\n',
  });
  const cloud = { AGENTAGE_DATA_URL: 'http://data.test', AGENTAGE_DATA_KEY_FILE: join(dir, 'key') };
  return { dir, cloud, env: { ...BASE_ENV, AGENTAGE_EXTENSION_DIR: dir } };
};

const runApi = async (dir: string, env: Record<string, string>) => {
  let db: Db | undefined;
  const importModule = async () => ({ create: (ctx: { db: Db }) => ((db = ctx.db), Router()) });
  server = await runPart({ dir, part: 'api', env, importModule, serve: { signals: [] } });
  return db as Db;
};

describe('runPart data client', () => {
  it('gives create a working ctx.db when the data env is set', async () => {
    const { dir, cloud, env } = await setup();
    const db = await runApi(dir, { ...env, ...cloud });
    expect(db('notes').mode).toBe('own');
  });

  it('gives a part without the data env no database', async () => {
    const { dir, env } = await setup();
    const db = await runApi(dir, env);
    expect(() => db('notes')).toThrow();
  });

  it('stops an api part when the data env is half set', async () => {
    const { dir, cloud, env } = await setup();
    const half = { ...env, AGENTAGE_DATA_URL: cloud.AGENTAGE_DATA_URL };
    await expect(runApi(dir, half)).rejects.toThrow(/set together or not at all/);
  });

  it('starts the ui part with a half-set or bad data env', async () => {
    const { dir, env } = await setup();
    await writeFile(join(dir, 'bad-key'), 'nope');
    const bad = { ...env, AGENTAGE_DATA_URL: 'x', AGENTAGE_DATA_KEY_FILE: join(dir, 'bad-key') };
    for (const e of [{ ...env, AGENTAGE_DATA_URL: 'http://data.test' }, bad]) {
      server = await runPart({ dir, part: 'ui', env: e, serve: { signals: [] } });
      const port = (server.address() as AddressInfo).port;
      expect((await fetch(`http://127.0.0.1:${port}/ui/0.1.0/probe.js`)).status).toBe(200);
      server.close();
    }
  });
  it('gives each caller its own files on a local stack (http dev issuer, AGENTAGE_LOCAL_DB_DIR)', async () => {
    const dir = await tempPackage({
      'package.json': json({
        ...API_MANIFEST,
        agentage: { ...agentage, databases: { repos: { type: 'git' } } },
      }),
    });
    const local = {
      ...BASE_ENV,
      AGENTAGE_ORIGIN: 'http://probe.next.agentage.io',
      AGENTAGE_ISSUER: 'http://127.0.0.1:9',
      AGENTAGE_EXTENSION_DIR: dir,
      AGENTAGE_LOCAL_DB_DIR: join(dir, 'db'),
    };
    const db = await runApi(dir, local);
    expect(() => db('repos').git).toThrow(expect.objectContaining({ code: 'NO_CALLER' }));
    const caller = { sub: 'usr_a', scopes: ['probe:write'] };
    expect(runAsCaller(caller, () => db('repos').git?.cwd)).toBe(
      join(dir, 'db', 'usr_a', 'probe', 'git', 'repos')
    );
  });
});
