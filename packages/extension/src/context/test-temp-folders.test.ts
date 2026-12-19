import { existsSync } from 'node:fs';
import { dirname } from 'node:path';
import { describe, expect, it } from 'vitest';
import { commandContext } from './test-command-context.js';
import { testDatabases } from './test-databases.js';
import { makeTempFolder, removeLeftoverTempFolders } from './test-temp-folders.js';

describe('test temp folders', () => {
  it('removes the database folder of a context on close', async () => {
    const test = testDatabases('tmpdb', {
      id: 'tmpdb',
      parts: { api: true },
      databases: { vaults: { type: 'git' } },
    });
    // The git folder is dataDir/_local/tmpdb/git/vaults.
    const cwd = test.provider('vaults').git?.cwd ?? '/nowhere';
    const root = dirname(dirname(dirname(dirname(cwd))));
    expect(root).toContain('agentage-db-');
    expect(existsSync(root)).toBe(true);
    await test.close();
    expect(existsSync(root)).toBe(false);
  });

  it('removes the working folder of a command context on close', async () => {
    const ctx = commandContext({ args: {} });
    const dir = ctx.dir;
    expect(existsSync(dir)).toBe(true);
    await ctx.close();
    expect(existsSync(dir)).toBe(false);
  });

  it('removes an unclosed folder in the exit hook function', () => {
    const dir = makeTempFolder('agentage-db-unclosed-');
    expect(existsSync(dir)).toBe(true);
    removeLeftoverTempFolders();
    expect(existsSync(dir)).toBe(false);
  });
});
