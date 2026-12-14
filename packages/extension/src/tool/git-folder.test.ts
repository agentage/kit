import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { usesGitFolder } from '../manifest/parts.js';
import { validateManifest } from '../manifest/read-manifest.js';
import { API_MANIFEST, json, tempPackage } from '../test-support/packages.js';
import { stageContainer } from './container-stage.js';
import { DATA_VOLUME, GIT_INSTALL, STORE_DIR } from './container-recipe.js';
import { stageContext } from './stage.js';

const manifest = (agentage: object) =>
  validateManifest({ ...API_MANIFEST, agentage: { id: 'probe', ...agentage } });

const CASES = [
  ['a git store', manifest({ parts: { api: true, store: 'git' } }), true],
  [
    'a git database and no store',
    manifest({ parts: { api: true }, databases: { vaults: { type: 'git' } } }),
    true,
  ],
  [
    'a git database for the cloud only',
    manifest({
      parts: { api: true },
      databases: { vaults: { type: { local: 'sqlite', cloud: 'git' } } },
    }),
    true,
  ],
  [
    'neither (a sqlite database)',
    manifest({ parts: { api: true }, databases: { notes: { type: 'sqlite' } } }),
    false,
  ],
] as const;

const dirOf = (pkg: object) =>
  tempPackage({
    'package.json': json(pkg),
    'package-lock.json': json({ lockfileVersion: 3 }),
    'dist/api/index.js': 'export const create = () => null;',
    'openapi.json': json({ openapi: '3.1.0', info: { version: '0.1.0' }, paths: {} }),
  });

const gitLines = (recipe: string) => [
  recipe.includes(GIT_INSTALL),
  recipe.includes(`AGENTAGE_DATA_DIR=${STORE_DIR}`),
  recipe.includes(`VOLUME ${DATA_VOLUME}`),
];

describe('the image recipe gives git and the data folder to a git store or a git database', () => {
  it.each(CASES)('%s', async (_name, pkg, git) => {
    expect(usesGitFolder(pkg)).toBe(git);
    const dir = await dirOf(pkg);
    const part = await readFile(
      join(await stageContext(dir, pkg, 'api', dir), 'Dockerfile'),
      'utf8'
    );
    const one = await readFile(join(await stageContainer(dir, pkg, dir), 'Dockerfile'), 'utf8');
    expect([gitLines(part), gitLines(one)]).toEqual([
      [git, git, git],
      [git, git, git],
    ]);
  });
});
