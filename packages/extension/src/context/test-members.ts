import { PackageSchema } from '../manifest/manifest.schema.js';
import { optionalSecretNames } from '../manifest/parts.js';
import { camelName, type ImagePartKind } from '../manifest/primitives.schema.js';
import { sharedMembers, type SharedValues } from '../shared/shared-members.js';
import { settingDefaults, type SettingValue } from './context.js';
import { packageManifest } from './package-extension.js';
import { withAbsent } from './secrets.js';
import { testDatabases, type TestDatabaseOptions } from './test-databases.js';

export interface TestMembersOptions {
  settings?: Record<string, SettingValue>;
  secrets?: Record<string, string>;
  // shared.<key> and used <owner>.<key> values, qualified, as ctx.setting() and ctx.secret() read them.
  shared?: SharedValues;
  // A package.json object to check keys and fill defaults from; left out, ./package.json of the same id.
  manifest?: unknown;
  // ctx.db(name): a throwaway SQLite file per name, the own migrations applied.
  databases?: TestDatabaseOptions;
}

// The manifest checks a key and gives the defaults only when it is given, or the test runs in the package of the same id.
export const testMembers = (
  options: TestMembersOptions,
  id: string,
  part: ImagePartKind | 'cli'
) => {
  const pkg =
    options.manifest === undefined ? packageManifest() : PackageSchema.parse(options.manifest);
  const agentage =
    options.manifest !== undefined || pkg?.agentage.id === id ? pkg?.agentage : undefined;
  const defaults = pkg && agentage ? settingDefaults(pkg) : {};
  const dbs = testDatabases(id, agentage, options.databases);
  const optional = optionalSecretNames(agentage && pkg).map((n) => [camelName(n), undefined]);
  const given = { ...Object.fromEntries(optional), ...options.secrets };
  const secrets = Object.freeze(part === 'cli' ? given : withAbsent(given, part, pkg));
  const input = {
    id,
    agentage,
    settings: Object.freeze({ ...defaults, ...options.settings }),
    secrets,
    values: options.shared,
  };
  return { members: sharedMembers({ ...input, databases: dbs.provider }), dbs, agentage };
};
