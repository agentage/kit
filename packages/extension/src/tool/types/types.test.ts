import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { API_MANIFEST, json, tempPackage } from '../../test-support/packages.js';
import { types } from './types.js';
import { UsesError } from './uses-check.js';

const manifest = (name: string, agentage: Record<string, unknown>) =>
  json({ ...API_MANIFEST, name, agentage: { parts: { api: true }, ...agentage } });

const MEMORY = manifest('@agentage/extension-memory', {
  id: 'memory',
  settings: {
    limit: { type: 'number', default: 10, share: 'read' },
    secret: { type: 'string', default: '' },
  },
  secrets: [{ name: 'api-key', share: 'read' }, 'private-key'],
  databases: { main: { share: 'read' }, inbox: { share: 'write' }, cache: {} },
});

const consumer = (uses: Record<string, string[]>) =>
  tempPackage({
    'package.json': manifest('echo', { id: 'echo', uses }),
    'node_modules/@agentage/extension-memory/package.json': MEMORY,
    'node_modules/plain/package.json': json({ name: 'plain', version: '1.0.0' }),
  });

const refusal = async (uses: Record<string, string[]>) => {
  const err: unknown = await types({ dir: await consumer(uses) }).catch((e: unknown) => e);
  return err instanceof UsesError ? [err.code, err.message] : err;
};

describe('agentage-extension types', () => {
  it('reads the owner from node_modules and writes src/agentage-env.d.ts', async () => {
    const dir = await consumer({ settings: ['memory.limit'], databases: ['memory.inbox:write'] });
    expect(await types({ dir })).toEqual({ file: 'src/agentage-env.d.ts', changed: true });
    const text = await readFile(join(dir, 'src/agentage-env.d.ts'), 'utf8');
    expect(text).toContain("    'memory.limit': number;\n");
    expect(text).toContain("    'memory.inbox': 'write';\n");
    expect(await types({ dir, check: true })).toEqual({
      file: 'src/agentage-env.d.ts',
      changed: false,
    });
  });

  it('--check fails when the file on disk differs, and writes nothing', async () => {
    const dir = await consumer({ secrets: ['memory.api-key'] });
    await expect(types({ dir, check: true })).rejects.toThrow(
      'src/agentage-env.d.ts is out of date: run agentage extension types'
    );
    await types({ dir });
    await writeFile(join(dir, 'src/agentage-env.d.ts'), 'stale\n');
    await expect(types({ dir, check: true })).rejects.toThrow('is out of date');
  });

  it('takes an owner from a folder given before node_modules', async () => {
    const owner = await tempPackage({
      'package.json': manifest('notes', { id: 'notes', databases: { main: { share: 'read' } } }),
    });
    const dir = await tempPackage({
      'package.json': manifest('echo', { id: 'echo', uses: { databases: ['notes.main'] } }),
    });
    await types({ dir, owners: [owner] });
    expect(await readFile(join(dir, 'src/agentage-env.d.ts'), 'utf8')).toContain(
      "'notes.main': 'read'"
    );
  });

  it('refuses a missing owner, a missing key, a key not shared and write on read', async () => {
    expect(await refusal({ settings: ['notes.limit'] })).toEqual([
      'OWNER_NOT_FOUND',
      'uses notes.limit: no extension notes is installed',
    ]);
    expect(await refusal({ settings: ['memory.nope'] })).toEqual([
      'KEY_NOT_FOUND',
      'uses memory.nope: memory has no setting nope',
    ]);
    expect(await refusal({ settings: ['memory.secret'] })).toEqual([
      'NOT_SHARED',
      'uses memory.secret: memory does not share setting secret',
    ]);
    expect(await refusal({ secrets: ['memory.private-key'] })).toEqual([
      'NOT_SHARED',
      'uses memory.private-key: memory does not share secret private-key',
    ]);
    expect(await refusal({ secrets: ['memory.gone'] })).toEqual([
      'KEY_NOT_FOUND',
      'uses memory.gone: memory has no secret gone',
    ]);
    expect(await refusal({ databases: ['memory.cache'] })).toEqual([
      'NOT_SHARED',
      'uses memory.cache: memory does not share database cache',
    ]);
    expect(await refusal({ databases: ['memory.gone'] })).toEqual([
      'KEY_NOT_FOUND',
      'uses memory.gone: memory has no database gone',
    ]);
    expect(await refusal({ databases: ['memory.main:write'] })).toEqual([
      'WRITE_ON_READ',
      'uses memory.main:write: memory shares database main to read only',
    ]);
  });

  it('names an owner whose manifest is not valid', async () => {
    const dir = await tempPackage({
      'package.json': manifest('echo', { id: 'echo', uses: { settings: ['bad.limit'] } }),
      'node_modules/bad/package.json': json({ name: 'bad', agentage: { id: 'bad' } }),
    });
    await expect(types({ dir })).rejects.toThrow(/node_modules\/bad: invalid agentage manifest/);
  });
});
