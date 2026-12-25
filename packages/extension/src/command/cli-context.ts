import { chmodSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { type Caller } from '../auth/token-check.js';
import { createLog } from '../log/log.js';
import { createSpan } from '../log/span.js';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { optionalSecretNames } from '../manifest/parts.js';
import { camelName } from '../manifest/primitives.schema.js';
import { ownSecretNames } from '../shared/declared.js';
import { ownShared, type ResolvedShared } from '../shared/resolve-shared.js';
import { SharedError } from '../shared/shared-error.js';
import { sharedMembers } from '../shared/shared-members.js';
import { type DatabaseProvider } from '../shared/shared.types.js';
import { type CliClient, type CliContext } from './command.types.js';
import { type Out, type Write } from './out.js';

// What the host knows about this run; user, client and dataDir only when it has them.
export interface CommandRun {
  command: string;
  args: CliContext['args'];
  out: Out;
  stderr: Write;
  user?: Caller | null;
  client?: CliClient;
  dataDir?: string;
  // The resolved values; left out, the own manifest's defaults and no used value.
  shared?: ResolvedShared;
  databases?: DatabaseProvider;
}

const unwired = (): Promise<never> =>
  Promise.reject(new Error('ctx.client: this host does not provide a client yet'));

const NO_CLIENT: CliClient = Object.freeze({ api: unwired, tool: unwired });

// Owner-only, made on first read, so --help and the build check never create a folder.
const ownDir = (dataDir: string | undefined, id: string) => (): string => {
  if (dataDir === undefined) throw new Error('ctx.dir: this host passes no data dir');
  const dir = join(dataDir, id);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  return dir;
};

// Own secrets by their ctx name; a declared one with no value throws on read, never reads empty.
const ownSecrets = (pkg: ExtensionPackage, given: Record<string, string>) => {
  const values: Record<string, string | undefined> = {};
  for (const name of ownSecretNames(pkg.agentage)) {
    const value = given[name];
    if (value || optionalSecretNames(pkg).includes(name))
      values[camelName(name)] = value || undefined;
    else
      Object.defineProperty(values, camelName(name), {
        enumerable: false,
        get: () => {
          throw new SharedError('NO_VALUE', `secret ${name}: declared, but the host gave no value`);
        },
      });
  }
  return Object.freeze(values);
};

const membersOf = (pkg: ExtensionPackage, run: CommandRun) => {
  const resolved = run.shared ?? ownShared(pkg.agentage);
  return sharedMembers({
    id: pkg.agentage.id,
    agentage: pkg.agentage,
    settings: Object.freeze({ ...resolved.settings }),
    secrets: ownSecrets(pkg, resolved.secrets),
    values: resolved.values,
    databases: run.databases,
  });
};

export const cliContext = (pkg: ExtensionPackage, run: CommandRun): CliContext => {
  const { id } = pkg.agentage;
  const tags = { extension: id, part: 'cli', version: pkg.version, base: { command: run.command } };
  const dir = ownDir(run.dataDir, id);
  const log = createLog(tags, run.stderr);
  return Object.freeze({
    extension: Object.freeze({ id, version: pkg.version, part: 'cli' as const }),
    args: Object.freeze(run.args),
    out: run.out,
    log,
    span: createSpan(log),
    user: run.user ?? null,
    client: run.client ?? NO_CLIENT,
    ...membersOf(pkg, run),
    get dir() {
      return dir();
    },
  });
};
