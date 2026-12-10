import { join } from 'node:path';
import { gitDir, readManifest } from '@agentage/extension/internal';
import { type BrokerChannel, type BrokerTargets } from './db-broker.js';
import { dataDirOf } from './daemon-files.js';
import { type InstallEntry } from './installation.js';
import { runInstaller } from './installer-call.js';
import { NO_SHARED, sharedLaunch } from './shared-launch.js';
import { assertSecrets } from './start-checks.js';
import { type Entry, type Next, type SupervisorDeps } from './supervisor.js';

// The package folder: the source itself, the folder an install gave, or the installer again.
const dirOf = async (deps: SupervisorDeps, entry: Entry, install: InstallEntry, given?: string) => {
  if (given) return given;
  if (install.source) return install.source;
  if (entry.dir && install.version === entry.install.version) return entry.dir;
  return (await runInstaller(deps, { id: entry.id, version: install.version })).dir;
};

// The folder and version to run: read and checked when the runner runs a package, else as listed.
export const packageOf = async (deps: SupervisorDeps, entry: Entry, to: Next) => {
  if (!deps.runner.readsPackage)
    return { dir: '', version: to.install.version ?? entry.version, shared: NO_SHARED };
  const dir = await dirOf(deps, entry, to.install, to.dir);
  const pkg = await readManifest(dir);
  assertSecrets(pkg, to.values.secrets);
  return { dir, version: pkg.version, shared: await sharedLaunch(deps, entry.id, dir, pkg) };
};

// The child's spec: own values, shared and used values, and its databases on the broker.
export const specOf = (
  deps: SupervisorDeps,
  entry: Entry,
  to: Next,
  got: Awaited<ReturnType<typeof packageOf>>
) => {
  const { sharedSettings, sharedSecrets, databases } = got.shared;
  const broker = deps.broker;
  const dataDir = join(deps.configDir, 'data');
  const user = deps.user.sub;
  return {
    ...{ id: entry.id, dir: got.dir, dataDir: dataDirOf(deps.configDir, entry.id), ...to.values },
    ...{ sharedSettings, sharedSecrets, origin: deps.origin(), storeOpenMs: deps.healthMs },
    userSub: user,
    ...(broker && { attach: (ch: BrokerChannel) => broker.attach(entry.id, databases, ch) }),
    gitFolders: gitFoldersOf(dataDir, user, databases),
  };
};

// The folder of each own git database of the child: it runs git there itself, so the daemon names the place.
// A used git database is the folder of another owner: none here, and the broker answers NOT_ALLOWED.
export const gitFoldersOf = (
  dataDir: string,
  user: string | undefined,
  targets: BrokerTargets
): Record<string, string> =>
  Object.fromEntries(
    Object.entries(targets)
      .filter(([name, t]) => t.type === 'git' && !name.includes('.'))
      .map(([name, t]) => [
        name,
        gitDir({
          dataDir,
          ownerId: t.owner,
          name: t.name,
          ...(t.global && { global: true }),
          ...(user !== undefined && { user }),
        }),
      ])
  );
