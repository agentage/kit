import { readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { readJsonIfExists, validateManifest } from '../../manifest/read-manifest.js';
import { type Agentage } from './uses-check.js';

type Found = Map<string, Agentage>;

const folders = async (nodeModules: string): Promise<string[]> => {
  const names = await readdir(nodeModules).catch(() => [] as string[]);
  const scoped = names.filter((name) => name.startsWith('@'));
  const inScopes = await Promise.all(
    scoped.map(async (scope) =>
      (await readdir(join(nodeModules, scope)).catch(() => [] as string[])).map(
        (n) => `${scope}/${n}`
      )
    )
  );
  const plain = names.filter((name) => !name.startsWith('@') && !name.startsWith('.'));
  return [...plain, ...inScopes.flat()].map((name) => join(nodeModules, name));
};

const nodeModulesUp = (dir: string): string[] => {
  const all: string[] = [];
  for (let at = resolve(dir); ; at = dirname(at)) {
    all.push(join(at, 'node_modules'));
    if (dirname(at) === at) return all;
  }
};

const idOf = (pkg: unknown): unknown =>
  (pkg as { agentage?: { id?: unknown } } | undefined)?.agentage?.id;

// The manifest is read as data, never run; an owner with a broken manifest is named.
const take = async (folder: string, wanted: Set<string>, found: Found): Promise<void> => {
  const pkg = await readJsonIfExists(join(folder, 'package.json')).catch(() => undefined);
  const id = idOf(pkg);
  if (typeof id !== 'string' || !wanted.has(id) || found.has(id)) return;
  try {
    found.set(id, validateManifest(pkg).agentage);
  } catch (err) {
    throw new Error(`${folder}: ${(err as Error).message}`);
  }
};

// The manifests of the owners a manifest uses: the given folders first, then node_modules upward.
export const findOwners = async (dir: string, ids: string[], paths: string[] = []) => {
  const wanted = new Set(ids);
  const found: Found = new Map();
  for (const folder of paths) await take(resolve(dir, folder), wanted, found);
  for (const nodeModules of nodeModulesUp(dir)) {
    if (found.size === wanted.size) break;
    for (const folder of await folders(nodeModules)) await take(folder, wanted, found);
  }
  return found;
};
