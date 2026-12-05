import { type SettingValue } from '../context/context.js';
import { resolveCore } from '../context/core-placeholder.js';
import { fits, type Setting } from '../context/settings.js';
import {
  isSharedKey,
  parseDatabaseUse,
  parseQualifiedKey,
  qualify,
  SHARED_OWNER,
} from '../manifest/qualified-key.js';
import { type DatabaseType } from '../manifest/share.schema.js';
import { type Env } from '../runtime/build-info.js';
import { checkUses } from '../tool/types/uses-check.js';
import {
  databaseModes,
  databaseTypeOf,
  ownKey,
  ownSecretNames,
  sharedSecretNames,
  type Agentage,
} from './declared.js';
import { SharedError } from './shared-error.js';
import { type DatabaseMode } from './shared.types.js';

type Bucket<T> = Readonly<Record<string, T>>;

// The values on disk, by owner (an extension id or `shared`), then by bare key or secret name.
export interface SharedBuckets {
  settings?: Bucket<Bucket<unknown>>;
  secrets?: Bucket<Bucket<string>>;
}

export interface DatabaseTarget {
  owner: string;
  name: string;
  mode: DatabaseMode;
  // The local engine the owner declared, set only when it is not sqlite.
  type?: DatabaseType;
}

export interface ResolvedShared {
  // Own bare keys with defaults, without shared.<key>.
  settings: Record<string, SettingValue>;
  // Own secrets by manifest name; a name with no value is left out.
  secrets: Record<string, string>;
  // shared.<key> and used <owner>.<key>, qualified: what a ctx reads with setting() and secret().
  values: { settings: Record<string, SettingValue>; secrets: Record<string, string> };
  // By the name ctx.db() takes.
  databases: Record<string, DatabaseTarget>;
  // Own keys with a value that the manifest does not declare.
  ignored: string[];
}

type Owners = ReadonlyMap<string, Agentage>;

const valueOf = (qualified: string, setting: Setting, given: unknown, env: Env): SettingValue => {
  if (given === undefined) return setting.default;
  const value = resolveCore(qualified, given, env);
  if (!fits(setting, value))
    throw new SharedError(
      'INVALID',
      `setting ${qualified}: ${JSON.stringify(given)} does not fit its declaration`
    );
  return value;
};

const ownSettings = (own: Agentage, buckets: SharedBuckets, env: Env) => {
  const given = ownKey(buckets.settings, own.id) ?? {};
  const declared = Object.entries(own.settings ?? {}).filter(([key]) => !isSharedKey(key));
  const settings = Object.fromEntries(
    declared.map(([key, s]) => [key, valueOf(qualify(own.id, key), s, ownKey(given, key), env)])
  );
  const ignored = Object.keys(given).filter((key) => !Object.hasOwn(settings, key));
  return { settings, ignored };
};

const sharedSettings = (own: Agentage, owners: Owners, buckets: SharedBuckets, env: Env) => {
  const at = (owner: string, key: string) => ownKey(ownKey(buckets.settings, owner), key);
  const shared = Object.entries(own.settings ?? {})
    .filter(([key]) => isSharedKey(key))
    .map(([key, s]) => [key, valueOf(key, s, at(SHARED_OWNER, parseQualifiedKey(key).key), env)]);
  const used = (own.uses?.settings ?? []).map((entry) => {
    const { owner, key } = parseQualifiedKey(entry);
    const setting = ownKey(owners.get(owner)?.settings, key) as Setting;
    return [entry, valueOf(entry, setting, at(owner, key), env)];
  });
  return Object.fromEntries([...shared, ...used]) as Record<string, SettingValue>;
};

const pairsWithValue = (pairs: [string, string | undefined][]): Record<string, string> =>
  Object.fromEntries(pairs.filter((pair): pair is [string, string] => Boolean(pair[1])));

const secretsOf = (own: Agentage, buckets: SharedBuckets) => {
  const at = (owner: string, name: string) => ownKey(ownKey(buckets.secrets, owner), name);
  const mine = ownSecretNames(own).map((name): [string, string | undefined] => [
    name,
    at(own.id, name),
  ]);
  const qualified = [...sharedSecretNames(own), ...(own.uses?.secrets ?? [])].map(
    (key): [string, string | undefined] => {
      const { owner, key: name } = parseQualifiedKey(key);
      return [key, at(owner, name)];
    }
  );
  return { secrets: pairsWithValue(mine), values: pairsWithValue(qualified) };
};

const targetOf = (
  owner: Agentage | undefined,
  id: string,
  name: string,
  mode: DatabaseMode
): DatabaseTarget => {
  const entry = ownKey(owner?.databases, name);
  const type = entry && databaseTypeOf(entry, 'local');
  return type && type !== 'sqlite' ? { owner: id, name, mode, type } : { owner: id, name, mode };
};

const databasesOf = (own: Agentage, owners: Owners): Record<string, DatabaseTarget> =>
  Object.fromEntries(
    Object.entries(databaseModes(own)).map(([name, mode]) => {
      if (mode === 'own') return [name, targetOf(own, own.id, name, mode)];
      const used = parseDatabaseUse(name);
      return [name, targetOf(owners.get(used.owner), used.owner, used.name, mode)];
    })
  );

// Pure: the own manifest, the manifests of used owners and the stored values give what a ctx reads.
export const resolveShared = (
  own: Agentage,
  owners: Owners,
  buckets: SharedBuckets,
  env: Env = {}
): ResolvedShared => {
  checkUses(own, owners);
  const { settings, ignored } = ownSettings(own, buckets, env);
  const { secrets, values } = secretsOf(own, buckets);
  const shared = sharedSettings(own, owners, buckets, env);
  return {
    settings,
    secrets,
    values: { settings: shared, secrets: values },
    databases: databasesOf(own, owners),
    ignored,
  };
};

// The own manifest alone: own and shared.<key> values; a used key reads as having no value.
export const ownShared = (own: Agentage, buckets: SharedBuckets = {}, env: Env = {}) =>
  resolveShared({ ...own, uses: undefined }, new Map(), buckets, env);
