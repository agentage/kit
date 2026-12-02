import { type Log } from '../log/log.js';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { defaultFits } from '../manifest/share.schema.js';
import { isSharedKey } from '../manifest/qualified-key.js';
import { type Env } from '../runtime/build-info.js';
import { resolveCore } from './core-placeholder.js';
import { settingDefaults, type SettingValue } from './context.js';

export type Setting = NonNullable<ExtensionPackage['agentage']['settings']>[string];

export const fits = (setting: Setting, value: unknown): value is SettingValue => {
  if (!defaultFits(setting.type, value)) return false;
  return !setting.enum || setting.enum.includes(String(value));
};

export const parseObject = (text: string): Record<string, unknown> => {
  const value: unknown = JSON.parse(text);
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error('AGENTAGE_SETTINGS is not a JSON object');
  }
  return value as Record<string, unknown>;
};

// The host's values over the defaults; a wrong type stops the start. A value is resolved before it is checked.
export const settingsOf = (
  pkg: ExtensionPackage,
  given: Record<string, unknown>,
  log: Log,
  env: Env = {}
) => {
  const declared = pkg.agentage.settings ?? {};
  const values = settingDefaults(pkg);
  for (const [key, value] of Object.entries(given)) {
    const setting = isSharedKey(key) ? undefined : declared[key];
    if (!setting) log.warn('setting not declared in the manifest, ignored', { setting: key });
    else {
      const resolved = resolveCore(key, value, env);
      if (!fits(setting, resolved))
        throw new Error(`setting ${key}: ${JSON.stringify(value)} does not fit its declaration`);
      values[key] = resolved;
    }
  }
  return values;
};

// The values as AGENTAGE_SETTINGS (JSON) of the image gives them.
export const settingsFromEnv = (pkg: ExtensionPackage, env: Env, log: Log) =>
  settingsOf(pkg, env['AGENTAGE_SETTINGS'] ? parseObject(env['AGENTAGE_SETTINGS']) : {}, log, env);
