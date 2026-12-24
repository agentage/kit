import { readdirSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';

const TESTS = /\.test\.|test-support|harness/;
const NAME = /\bAGENTAGE_[A-Z][A-Z0-9_]*[A-Z0-9]\b/g;

const filesOf = (root, dir) =>
  readdirSync(join(root, dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(ts|tsx)$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name))
    .filter((path) => !TESTS.test(path));

// Each AGENTAGE_* name in the sources of the packages, with the packages that hold it.
export const envNames = (root) => {
  const found = new Map();
  for (const path of filesOf(root, 'packages')) {
    const [, pkg, folder] = path.slice(root.length).split(sep).filter(Boolean);
    if (folder !== 'src') continue;
    for (const [name] of readFileSync(path, 'utf8').matchAll(NAME))
      found.set(name, (found.get(name) ?? new Set()).add(pkg));
  }
  return new Map([...found].sort(([a], [b]) => (a < b ? -1 : 1)));
};

// The table of docs/environment.md; a name with no meaning, or a meaning with no name, throws.
export const envTable = (names, meanings) => {
  const missing = [...names.keys()].filter((name) => !meanings[name]);
  const gone = Object.keys(meanings).filter((name) => !names.has(name));
  if (missing.length) throw new Error(`no meaning in scripts/env-meanings.mjs: ${missing.join()}`);
  if (gone.length) throw new Error(`no source reads: ${gone.join()}`);
  const rows = [...names].map(([name, pkgs]) => {
    const { by, text } = meanings[name];
    return `| \`${name}\` | ${[...pkgs].sort().join(', ')} | ${by} | ${text} |`;
  });
  return ['| Name | Package | Set by | Meaning |', '| --- | --- | --- | --- |', ...rows].join('\n');
};
