import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { mountedIn, unmountedIn } from '../manifest/parts.js';
import { camelName, type ImagePartKind as Part } from '../manifest/primitives.schema.js';

// Empty on purpose: `declare module '@agentage/extension' { interface Secrets { githubRead: string } }` adds names.
export interface Secrets {}

export const SECRETS_DIR = '/run/secrets';

// Only a missing file reads as no value; any other error stops the part with its code.
export const readSecretFile = (file: string, refused: string): Promise<string> =>
  readFile(file, 'utf8').then(
    (text) => text.replace(/\r?\n$/, ''),
    (err: NodeJS.ErrnoException) => {
      if (err.code === 'ENOENT') return '';
      throw new Error(`${refused} cannot be read: ${err.code ?? 'unknown'}`);
    }
  );

const refusal = (part: Part) => (name: string) => `${part} refused to start: secret ${name}`;

// Each name the part mounts, from value(name); an empty value stops the part, named, never valued.
export const secretsFrom = async (
  pkg: ExtensionPackage,
  part: Part,
  value: (name: string) => Promise<string>
) => {
  const refused = refusal(part);
  const read = mountedIn(pkg, part).map(async (name) => [name, await value(name)] as const);
  const pairs = await Promise.all(read);
  const missing = pairs.find(([, value]) => value === '');
  if (missing) throw new Error(`${refused(missing[0])} has no value`);
  const secrets: Record<string, string> = Object.fromEntries(
    pairs.map(([name, value]) => [camelName(name), value])
  );
  return Object.freeze(withAbsent(secrets, part, pkg));
};

// Each declared name from its mounted file; a missing or empty file stops the part, named, never valued.
export const readSecrets = (pkg: ExtensionPackage, part: Part, dir: string) =>
  secretsFrom(pkg, part, (name) => readSecretFile(join(dir, name), refusal(part)(name)));

// A secret of other parts throws on read, never reads empty; spread and keys skip it.
export const withAbsent = (values: Record<string, string>, part: Part, pkg?: ExtensionPackage) => {
  for (const name of unmountedIn(pkg, part))
    Object.defineProperty(values, camelName(name), {
      enumerable: false,
      get: () => {
        throw new Error(`secret ${name} is not mounted in ${part}`);
      },
    });
  return values;
};
