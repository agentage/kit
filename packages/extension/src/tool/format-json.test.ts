import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { formatJson } from './format-json.js';

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

const scratch = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'format-json-'));
  dirs.push(dir);
  await writeFile(join(dir, 'package.json'), '{}');
  return dir;
};

const withPrettier = async (rc?: string) => {
  const dir = await scratch();
  const real = dirname(createRequire(import.meta.url).resolve('prettier/package.json'));
  await mkdir(join(dir, 'node_modules'));
  await symlink(real, join(dir, 'node_modules', 'prettier'));
  if (rc) await writeFile(join(dir, '.prettierrc'), rc);
  return dir;
};

const VALUE = { required: ['a', 'b'], nested: { list: [1, 2] } };

describe('formatJson', () => {
  it('gives the plain two-space JSON when the extension has no prettier', async () => {
    const text = await formatJson(await scratch(), 'a.json', VALUE);
    expect(text).toBe(`${JSON.stringify(VALUE, null, 2)}\n`);
  });

  it("gives what the extension's prettier gives: short arrays on one line", async () => {
    const text = await formatJson(await withPrettier(), 'a.json', VALUE);
    expect(text).toContain('"required": ["a", "b"]');
    expect(text.endsWith('}\n')).toBe(true);
  });

  it("follows the extension's prettier config", async () => {
    const text = await formatJson(await withPrettier('{"tabWidth":4}'), 'a.json', { a: { b: 1 } });
    expect(text).toContain('\n        "b": 1');
  });
});
