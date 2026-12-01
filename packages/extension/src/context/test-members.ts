import { type ImagePartKind } from '../manifest/primitives.schema.js';
import { sharedMembers, type SharedValues } from '../shared/shared-members.js';
import { type SettingValue } from './context.js';
import { packageManifest } from './package-extension.js';
import { withAbsent } from './secrets.js';
import { testDatabases, type TestDatabaseOptions } from './test-databases.js';

export interface TestMembersOptions {
  settings?: Record<string, SettingValue>;
  secrets?: Record<string, string>;
  // shared.<key> and used <owner>.<key> values, qualified, as ctx.setting() and ctx.secret() read them.
  shared?: SharedValues;
  // ctx.db(name): a throwaway SQLite file per name, the own migrations applied.
  databases?: TestDatabaseOptions;
}

// The manifest checks a key only when the test runs in the package of the same id.
export const testMembers = (
  options: TestMembersOptions,
  id: string,
  part: ImagePartKind | 'cli'
) => {
  const pkg = packageManifest();
  const agentage = pkg?.agentage.id === id ? pkg.agentage : undefined;
  const dbs = testDatabases(id, agentage, options.databases);
  const given = { ...options.secrets };
  const secrets = Object.freeze(part === 'cli' ? given : withAbsent(given, part, pkg));
  const input = {
    id,
    agentage,
    settings: { ...options.settings },
    secrets,
    values: options.shared,
  };
  return { members: sharedMembers({ ...input, databases: dbs.provider }), dbs };
};
