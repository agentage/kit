import { join } from 'node:path';
import { type SettingValue } from '../context/context.js';
import { resolveCore } from '../context/core-placeholder.js';
import { readSecretFile } from '../context/secrets.js';
import { fits, parseObject } from '../context/settings.js';
import { type Log } from '../log/log.js';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { isSharedKey } from '../manifest/qualified-key.js';
import { type Env } from '../runtime/build-info.js';
import { qualifiedSecretNames } from './declared.js';
import { type SharedValues } from './shared-members.js';

// JSON: qualified key to value, for shared.<key> and used <owner>.<key>; own keys stay in AGENTAGE_SETTINGS.
export const SHARED_SETTINGS_ENV = 'AGENTAGE_SHARED_SETTINGS';

const isValue = (value: unknown): value is SettingValue =>
  ['string', 'number', 'boolean'].includes(typeof value);

// A shared.<key> fits the own declaration; a used value was checked by the host against its owner.
const checked = (pkg: ExtensionPackage, key: string, given: unknown, env: Env) => {
  const own = isSharedKey(key) ? pkg.agentage.settings?.[key] : undefined;
  const used = pkg.agentage.uses?.settings?.includes(key);
  if (!own && !used) return undefined;
  const value = resolveCore(key, given, env);
  if (own ? !fits(own, value) : !isValue(value))
    throw new Error(`setting ${key}: ${JSON.stringify(given)} does not fit its declaration`);
  return value as SettingValue;
};

// The host's shared and used values; a key the manifest does not declare is ignored with a warning.
export const sharedSettingsOf = (
  pkg: ExtensionPackage,
  given: Record<string, unknown>,
  log: Log,
  env: Env = {}
): Record<string, SettingValue> => {
  const values: Record<string, SettingValue> = {};
  for (const [key, value] of Object.entries(given)) {
    const fit = checked(pkg, key, value, env);
    if (fit === undefined)
      log.warn('shared setting not declared in the manifest, ignored', { setting: key });
    else values[key] = fit;
  }
  return values;
};

export const sharedSettingsFromEnv = (pkg: ExtensionPackage, env: Env, log: Log) =>
  sharedSettingsOf(
    pkg,
    env[SHARED_SETTINGS_ENV] ? parseObject(env[SHARED_SETTINGS_ENV]) : {},
    log,
    env
  );

// Files named <owner>.<name> beside the own ones; a missing file reads as no value, never a stop.
export const readSharedSecrets = async (pkg: ExtensionPackage, dir: string) => {
  const names = qualifiedSecretNames(pkg.agentage);
  const read = names.map(async (name) => [
    name,
    await readSecretFile(join(dir, name), `secret ${name}`),
  ]);
  return Object.fromEntries((await Promise.all(read)).filter(([, value]) => value !== ''));
};

// The in-process host's values, kept to the names the manifest declares.
export const sharedSecretsOf = (pkg: ExtensionPackage, given: Record<string, string> = {}) =>
  Object.fromEntries(
    qualifiedSecretNames(pkg.agentage).flatMap((name) => (given[name] ? [[name, given[name]]] : []))
  );

export const sharedValuesOf = (
  settings: Record<string, SettingValue>,
  secrets: Record<string, string>
): SharedValues =>
  Object.freeze({ settings: Object.freeze(settings), secrets: Object.freeze(secrets) });
