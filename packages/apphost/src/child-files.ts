import { mkdir, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  secretNames,
  SecretNameSchema,
  readManifest,
  clearOldLock,
  parseQualifiedKey,
  qualifiedSecretNames,
  workerAskOf,
  type ExtensionPackage,
} from '@agentage/extension/internal';
import { runDirOf } from './daemon-files.js';
import { clearRunLock } from './run-lock.js';

interface RunSpec {
  id: string;
  dir: string;
  dataDir: string;
  secrets: Record<string, string>;
  sharedSecrets?: Record<string, string>;
  // The folder of each git database of the child, by name.
  gitFolders?: Record<string, string>;
}

export interface RunFolders {
  runDir: string;
  secretsDir: string;
  tmpDir: string;
  // run/{id}/work, set by fillRun when the worker asks for a work folder.
  workDir?: string;
  // The first folder this launch made up to run/{id}, and data/{id}: a failed first start leaves none.
  made: { run?: string; data: boolean; git: [string, string][] };
}

// The supervisor's dataDir is <configDir>/data/{id}, so run/{id} sits beside data/ (C2).
export const configDirOf = (dataDir: string): string => dirname(dirname(dataDir));

// Only the names the package declares now: a row can still hold one an older version declared.
const declared = (pkg: ExtensionPackage, spec: RunSpec): [string, string][] => {
  const names = new Set(secretNames(pkg));
  const given = Object.entries(spec.secrets).filter(([name]) => names.has(name));
  return given.map(([name, value]) => [SecretNameSchema.parse(name), value]);
};

// <owner>.<name> files: only a shared.<name> it declares or an <owner>.<name> it uses (D125.3).
const qualifiedFile = (name: string): string => {
  const { owner, key } = parseQualifiedKey(name);
  return `${SecretNameSchema.parse(owner)}.${SecretNameSchema.parse(key)}`;
};

const sharedFiles = (pkg: ExtensionPackage, spec: RunSpec): [string, string][] => {
  const names = new Set(qualifiedSecretNames(pkg.agentage));
  const given = Object.entries(spec.sharedSecrets ?? {}).filter(([name]) => names.has(name));
  return given.map(([name, value]) => [qualifiedFile(name), value]);
};

// The folders first, so undoRun knows what this launch made; data/{id} before the fork (PGlite).
export const makeRun = async (spec: RunSpec): Promise<RunFolders> => {
  const runDir = runDirOf(configDirOf(spec.dataDir), spec.id);
  const made = {
    run: await mkdir(runDir, { recursive: true, mode: 0o700 }),
    data: false,
    git: [] as [string, string][],
  };
  const run = { runDir, secretsDir: join(runDir, 'secrets'), tmpDir: join(runDir, 'tmp'), made };
  const undo = async (err: unknown): Promise<never> => {
    await undoRun(run, spec.dataDir);
    throw err;
  };
  // A git folder with its parents: the child may write in it, not in what is above it.
  for (const folder of Object.values(spec.gitFolders ?? {}).sort()) {
    const first = await mkdir(folder, { recursive: true, mode: 0o700 }).catch(undo);
    if (first !== undefined) made.git.push([first, folder]);
  }
  const data = await mkdir(spec.dataDir, { recursive: true }).catch(undo);
  made.data = data !== undefined;
  return run;
};

// Empty at each start, as the tmpfs of up --docker; the daemon does not cap its size.
const freshWork = async (run: RunFolders, pkg: ExtensionPackage): Promise<void> => {
  const workDir = join(run.runDir, 'work');
  await rm(workDir, { recursive: true, force: true });
  if (!workerAskOf(pkg.agentage)?.work) return void delete run.workDir;
  await mkdir(workDir, { mode: 0o700 });
  run.workDir = workDir;
};

// Fresh secrets and tmp; the old lock beside data/{id} and a left-over run lock are cleared.
export const fillRun = async (run: RunFolders, spec: RunSpec): Promise<void> => {
  for (const dir of [run.secretsDir, run.tmpDir]) {
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { mode: 0o700 });
  }
  await clearOldLock(`${spec.dataDir}.lock`);
  await clearRunLock(join(run.runDir, 'store.lock'), run.runDir);
  const pkg = await readManifest(spec.dir);
  await freshWork(run, pkg);
  for (const [name, value] of [...declared(pkg, spec), ...sharedFiles(pkg, spec)])
    await writeFile(join(run.secretsDir, name), value, { mode: 0o600 });
};

// From dir up to top, each folder only while it is empty: rmdir refuses one that is not.
const emptyUpTo = async (dir: string, top: string): Promise<void> => {
  for (; dir.startsWith(top); dir = dirname(dir)) if (await rmdir(dir).catch(() => 'kept')) return;
};

// A child that never reported its port: what this launch made goes, run/ only while empty.
export const undoRun = async ({ runDir, made }: RunFolders, dataDir: string): Promise<void> => {
  if (made.run) await rm(runDir, { recursive: true, force: true });
  if (made.run) await emptyUpTo(dirname(runDir), made.run);
  if (made.data) await rmdir(dataDir).catch(() => undefined);
  for (const [first, folder] of made.git.reverse()) await emptyUpTo(folder, first);
};
