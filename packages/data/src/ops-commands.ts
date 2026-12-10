import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { type Writable } from 'node:stream';
import { parseArgs } from 'node:util';
import { type Env } from './config.js';
import { snapshotTo } from './ops-snapshot.js';
import { leaves, realDir, stageTree, tarTo, treeBytes, userDir } from './ops-tree.js';

export type OpsIo = { env: Env; stdout: Writable; stderr: Writable };
type Flags = { yes?: boolean; 'files-only'?: boolean };

const PG_LINE =
  'postgres: the rows of this user in shared tables are NOT covered (delete-user and export-user do not use the admin door on postgres yet)\n';
const USAGE =
  'usage: ops export-user <user> | delete-user <user> --yes --files-only | snapshot (archives go to stdout)\n';

// The copy goes to a temp folder (TMPDIR), never into memory, and is removed after the tar.
const withStage = async (run: (stage: string) => Promise<void>) => {
  const stage = await mkdtemp(join(tmpdir(), 'agentage-data-ops-'));
  try {
    await run(stage);
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
};

export const exportUser = async (dataDir: string, user: string, io: OpsIo) => {
  const dir = userDir(dataDir, user);
  const found = await realDir(dir);
  await withStage(async (stage) => {
    if (found) await stageTree(dir, join(stage, user));
    else await mkdir(join(stage, user));
    await tarTo(stage, [user], io.stdout);
  });
  io.stderr.write(found ? PG_LINE : `no files of user ${user}\n${PG_LINE}`);
};

// The backup copy of the whole data folder (spec section 9), in the member layout of estate backup-data-node.sh.
export const snapshot = (dataDir: string, io: OpsIo) =>
  withStage((stage) => snapshotTo(dataDir, stage, io.stdout));

// Fail closed: only a refused connection proves that no service holds the files.
export const serviceLive = async (env: Env): Promise<boolean> => {
  const port = env['PORT'] ?? '8080';
  if (!/^\d{1,5}$/.test(port)) return true;
  try {
    await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) });
    return true;
  } catch (err) {
    return (err as { cause?: { code?: string } }).cause?.code !== 'ECONNREFUSED';
  }
};

const refuseDelete = async (flags: Flags, env: Env) => {
  if (!flags.yes) throw new Error('refused: delete-user needs --yes');
  if (!flags['files-only'])
    throw new Error(`refused: ${PG_LINE.trim()}; pass --files-only to delete the files only`);
  if (await serviceLive(env))
    throw new Error(
      'refused: the data service may run on this host (it answers, or it is not proven stopped); stop it first (see docs)'
    );
};

export const deleteUser = async (dataDir: string, user: string, flags: Flags, io: OpsIo) => {
  const dir = userDir(dataDir, user);
  await refuseDelete(flags, io.env);
  if (!(await realDir(dir))) return void io.stderr.write(`nothing to remove for ${user}\n`);
  const parts = await leaves(dir, 3);
  const sizes = await Promise.all(parts.map(treeBytes));
  const total = await treeBytes(dir);
  await rm(dir, { recursive: true });
  const rel = (p: string) => relative(resolve(dataDir), p);
  parts.forEach((p, i) => io.stderr.write(`removed ${rel(p)} ${sizes[i]} bytes\n`));
  io.stderr.write(`removed ${user} ${total} bytes in all\n${PG_LINE}`);
};

const dispatch = (command: string | undefined, user: string, flags: Flags, io: OpsIo) => {
  const dataDir = io.env['AGENTAGE_DATA_DIR'] ?? '/data';
  if (command === 'export-user') return exportUser(dataDir, user, io);
  if (command === 'delete-user') return deleteUser(dataDir, user, flags, io);
  if (command === 'snapshot') return snapshot(dataDir, io);
  throw new Error(`refused: unknown command ${command ?? '(none)'}`);
};

// The operator commands (spec 3.2): run in the image, never an HTTP route; exit 0 only when done.
export const runOps = async (argv: string[], io: OpsIo): Promise<number> => {
  try {
    const options = { yes: { type: 'boolean' }, 'files-only': { type: 'boolean' } } as const;
    const read = parseArgs({ args: argv, options, allowPositionals: true });
    const [command, user = ''] = read.positionals;
    if (read.positionals.length > (command === 'snapshot' ? 1 : 2))
      throw new Error(`refused: unexpected argument ${read.positionals.at(-1)}`);
    await dispatch(command, user, read.values, io);
    return 0;
  } catch (err) {
    io.stderr.write(`${err instanceof Error ? err.message : String(err)}\n${USAGE}`);
    return 1;
  }
};
