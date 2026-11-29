import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

// The extension's own copy first (its devDependencies), else the one beside the kit (the cli's).
export const resolveFrom = (dir: string, name: string): string | undefined => {
  for (const base of [join(dir, 'package.json'), import.meta.url]) {
    try {
      return createRequire(base).resolve(name);
    } catch {
      // not there: the next base
    }
  }
  return undefined;
};

export const needed = (dir: string, name: string): string => {
  const file = resolveFrom(dir, name);
  if (!file) throw new Error(`the app part needs ${name}: npm install --save-dev ${name}`);
  return file;
};

// A CommonJS module comes back as its default export.
export const loadFrom = async <T>(dir: string, name: string): Promise<T> => {
  const mod = (await import(pathToFileURL(needed(dir, name)).href)) as { default?: T } & T;
  return mod.default ?? mod;
};

export const packageDir = (dir: string, name: string): string =>
  dirname(needed(dir, `${name}/package.json`));

export const TOKENS = '@agentage/components/styles/tokens.css';

const BUILD_DEPS = [
  'esbuild',
  'postcss',
  '@tailwindcss/postcss',
  'tailwindcss',
  '@agentage/components',
];
// The library root is ESM only, so a require lookup probes its tokens file.
const PROBE: Record<string, string> = { '@agentage/components': TOKENS };

// One clear error, before any work, for the build tools the extension did not install.
export const requireBuildDeps = (dir: string, find = resolveFrom): void => {
  const missing = BUILD_DEPS.filter((name) => !find(dir, PROBE[name] ?? name));
  if (missing.length)
    throw new Error(
      `the app build needs ${missing.join(', ')}: npm install --save-dev ${missing.join(' ')}`
    );
};
