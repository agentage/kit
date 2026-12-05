import { createRequire } from 'node:module';
import { join } from 'node:path';

type Prettier = {
  resolveConfig: (file: string) => Promise<Record<string, unknown> | null>;
  format: (text: string, options: Record<string, unknown>) => Promise<string>;
};

const plain = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

// require, not import: prettier 3's CJS entry has no named exports under a dynamic import.
const loadPrettier = (dir: string): Prettier =>
  createRequire(join(dir, 'package.json'))('prettier') as Prettier;

// The extension's own prettier (not a kit dependency) so check --write passes its format:check.
export const formatJson = async (dir: string, file: string, value: unknown): Promise<string> => {
  try {
    const prettier = loadPrettier(dir);
    const path = join(dir, file);
    const config = await prettier.resolveConfig(path);
    return await prettier.format(plain(value), { ...config, filepath: path });
  } catch {
    return plain(value);
  }
};
