import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { optionalSecretNames } from '../../manifest/parts.js';
import { readManifest } from '../../manifest/read-manifest.js';
import { ENV_TYPES_FILE, envTypes } from './env-types.js';
import { findOwners } from './owners.js';
import { checkUses, usedOwners } from './uses-check.js';

export interface TypesOptions {
  dir?: string;
  check?: boolean;
  // Extension package folders to read owners from before node_modules.
  owners?: string[];
}

export interface TypesResult {
  file: string;
  changed: boolean;
}

const onDisk = (file: string): Promise<string | undefined> =>
  readFile(file, 'utf8').catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return undefined;
    throw err;
  });

// Writes src/agentage-env.d.ts from the manifest and its owners; with check, only compares.
export const types = async (options: TypesOptions = {}): Promise<TypesResult> => {
  const dir = options.dir ?? '.';
  const pkg = await readManifest(dir);
  const own = pkg.agentage;
  const owners = await findOwners(dir, usedOwners(own), options.owners);
  checkUses(own, owners);
  const text = envTypes(own, owners, optionalSecretNames(pkg));
  const file = join(dir, ENV_TYPES_FILE);
  const changed = (await onDisk(file)) !== text;
  if (options.check && changed) {
    throw new Error(`${ENV_TYPES_FILE} is out of date: run agentage extension types`);
  }
  if (changed && !options.check) {
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, text);
  }
  return { file: ENV_TYPES_FILE, changed };
};
