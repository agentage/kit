import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { validateManifest } from '../manifest/read-manifest.js';
import { API_MANIFEST, SHA, tempDir } from '../test-support/packages.js';
import { createContext } from './context.js';
import { createTestContext } from './test-context.js';

const ctxOf = (agentage: object, dataDir?: string) =>
  createContext({
    pkg: validateManifest({ ...API_MANIFEST, agentage: { id: 'probe', ...agentage } }),
    part: 'api',
    origin: 'http://127.0.0.1',
    commit: SHA,
    ...(dataDir !== undefined && { dataDir }),
  });

const GIT_DB = { databases: { vaults: { type: 'git' } } };

describe('ctx.dataDir', () => {
  it('a git database with no store: the host folder, made when absent', async () => {
    const dir = join(await tempDir('agentage-data-dir-'), 'data', 'probe');
    expect(ctxOf({ parts: { api: true }, ...GIT_DB }, dir).dataDir).toBe(dir);
    expect(existsSync(dir)).toBe(true);
  });

  it('a git database beside a git store: the same folder as ctx.store.gitRoot of the host', async () => {
    const dir = await tempDir('agentage-data-dir-');
    expect(ctxOf({ parts: { api: true, store: 'git' }, ...GIT_DB }, dir).dataDir).toBe(dir);
  });

  it('none without a git database, beside a postgres store, or with no host folder', async () => {
    const dir = await tempDir('agentage-data-dir-');
    const none = [
      ctxOf({ parts: { api: true, store: 'git' } }, dir),
      ctxOf({ parts: { api: true, store: 'postgres' }, ...GIT_DB }, dir),
      ctxOf({ parts: { api: true }, ...GIT_DB }, ''),
      ctxOf({ parts: { api: true }, ...GIT_DB }),
    ];
    expect(none.map((ctx) => ctx.dataDir)).toEqual([undefined, undefined, undefined, undefined]);
    expect(none.every((ctx) => !('dataDir' in ctx))).toBe(true);
  });

  it('a test context takes the folder it is given', async () => {
    const dir = await tempDir('agentage-data-dir-');
    const ctx = createTestContext({ store: false, dataDir: dir });
    expect([ctx.dataDir, createTestContext({ store: false }).dataDir]).toEqual([dir, undefined]);
    await ctx.close();
  });
});
