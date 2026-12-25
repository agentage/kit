import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type ExtensionPackage } from '../../manifest/manifest.schema.js';
import { hasStore, secretNames, optionalSecretNames } from '../../manifest/parts.js';
import { readJsonIfExists } from '../../manifest/read-manifest.js';
import { type Env } from '../../runtime/build-info.js';
import { clickhouseUrl, STORE_URL_SECRET } from './compose.js';
import { LOCAL_DIR } from './local-record.js';

const FILE = `${LOCAL_DIR}/secrets.json`;

export const secretEnvName = (name: string): string =>
  `AGENTAGE_SECRET_${name.toUpperCase().replace(/-/g, '_')}`;

// A parse error quotes the text, so any error is replaced by one that names only the file.
const fileValues = (dir: string) =>
  readJsonIfExists(join(dir, FILE)).then(
    (value) => (value ?? {}) as Record<string, unknown>,
    (err: NodeJS.ErrnoException) => {
      const why = err.code ? 'cannot be read' : 'is not valid JSON';
      return Promise.reject(new Error(`up stopped: ${FILE} ${why}`));
    }
  );

const valueOf = (name: string, env: Env, file: Record<string, unknown>, optional: boolean) => {
  const value = env[secretEnvName(name)] || file[name];
  if (typeof value === 'string' && value !== '') return value;
  if (optional) return '';
  throw new Error(
    `up stopped: secret ${name} has no value: set ${secretEnvName(name)} or "${name}" in ${FILE}`
  );
};

// Each value as a file compose mounts at /run/secrets/<name>; the env wins over the file.
export const writeUpSecrets = async (dir: string, pkg: ExtensionPackage, env: Env) => {
  const names = secretNames(pkg);
  if (names.length === 0) return undefined;
  const file = await fileValues(dir);
  const optional = optionalSecretNames(pkg);
  const files = names
    .map((name) => ({
      name,
      path: join(dir, LOCAL_DIR, 'secrets', name),
      value: valueOf(name, env, file, optional.includes(name)),
    }))
    .filter(({ value }) => value !== '');
  await mkdir(join(dir, LOCAL_DIR, 'secrets'), { recursive: true, mode: 0o700 });
  // 0644 in a 0700 folder: the part's node user reads the bind mount; chmod fixes an older file.
  for (const { path, value } of files)
    await writeFile(path, value, { mode: 0o644 }).then(() => chmod(path, 0o644));
  return Object.fromEntries(files.map(({ name, path }) => [name, path]));
};

// A clickhouse store's URL as one more secret file: mounted at /run/secrets/store-url like the estate does.
export const withStoreUrl = async (
  dir: string,
  pkg: ExtensionPackage,
  files: Record<string, string> | undefined
) => {
  if (!hasStore(pkg, 'clickhouse')) return files;
  if (files?.[STORE_URL_SECRET])
    throw new Error(
      `up stopped: the declared secret ${STORE_URL_SECRET} would be replaced by the clickhouse store URL: rename it`
    );
  const path = join(dir, LOCAL_DIR, 'secrets', STORE_URL_SECRET);
  await mkdir(join(dir, LOCAL_DIR, 'secrets'), { recursive: true, mode: 0o700 });
  await writeFile(path, clickhouseUrl(pkg.agentage.id), { mode: 0o644 }).then(() =>
    chmod(path, 0o644)
  );
  return { ...files, [STORE_URL_SECRET]: path };
};
