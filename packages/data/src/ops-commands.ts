import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { type Writable } from 'node:stream';
import { parseArgs } from 'node:util';
import { createLog } from '@agentage/extension/internal';
import { type Env } from './config.js';
import { dropFromOldRepo, oldRepoOf } from './ops-old-repo.js';
import { deleteMigration, type MigrationService } from './ops-migrations.js';
import { type Count, rowsOf } from './ops-pg.js';
import { askOps, serviceLive } from './ops-socket.js';
import { splitGit, type SplitFlags } from './ops-split-git.js';
import { snapshotTo } from './ops-snapshot.js';
import { leaves, realDir, stageTree, tarTo, treeBytes, userDir } from './ops-tree.js';

export type OpsIo = { env: Env; stdout: Writable; stderr: Writable };
type Flags = { yes?: boolean; 'files-only'?: boolean } & SplitFlags;
// One folder of the report of delete-user, with the bytes that its walk counted.
type Part = { p: string; bytes: number };

// The rows of postgres are reached only in the container of the data service (ops-pg.ts).
const PG_LINE =
  'postgres: the rows of this user are NOT covered here; run the command in the container of the data service (docker exec) to get them\n';
const KEPT_LINE = 'postgres: the rows of this user are kept (--files-only)\n';
const USAGE =
  'usage: ops export-user <user> | delete-user <user> --yes [--files-only] [--from <old repo> --ext <id>] | snapshot (archives go to stdout)\n' +
  '       | split-git --from <bare repo> --ext <id> [--dry-run] (--copy | --back-sync)\n' +
  '       | delete-migration <ext> <name> <file> (--yes | --dry-run)\n';

// The log of a command is JSON lines on stderr: stdout is the archive.
const opsLog = (env: Env) =>
  createLog({ extension: 'data', part: 'ops', version: env['VERSION'] ?? '0.0.0' });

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
  const rows = await rowsOf(io.env, opsLog(io.env));
  try {
    await withStage(async (stage) => {
      if (found) await stageTree(dir, join(stage, user));
      else await mkdir(join(stage, user));
      // The rows of the user go into the tar as JSON lines, a file by table.
      const counts = rows ? await rows.copy(user, join(stage, user)) : [];
      await tarTo(stage, [user], io.stdout);
      for (const c of counts) io.stderr.write(`postgres ${c.place}/${c.table}: ${c.rows} rows\n`);
    });
    if (!found) io.stderr.write(`no files of user ${user}\n`);
    if (!rows) io.stderr.write(PG_LINE);
  } finally {
    await rows?.end();
  }
};

// The backup copy of the whole data folder (spec section 9), in the member layout of estate backup-data-node.sh.
export const snapshot = (dataDir: string, io: OpsIo) =>
  withStage((stage) => snapshotTo(dataDir, stage, io.stdout));

// `rows`: this process reaches the rows of the user on postgres. Without them a delete covers files only.
const refuseDelete = (flags: Flags, rows: boolean) => {
  if (!flags.yes) throw new Error('refused: delete-user needs --yes');
  if (!rows && !flags['files-only'])
    throw new Error(`refused: ${PG_LINE.trim()}; pass --files-only to delete the files only`);
};

// The ops socket of the service, in the container of the service (config.ts has the same default).
const opsSocket = (env: Env) => env['AGENTAGE_DATA_OPS_SOCKET'] ?? '/tmp/agentage-data-ops.sock';

// The running service closes the handles of the user and refuses its calls. True when it did: the command
// must release the user at the end. With no service on the socket the port check decides (fail closed).
// It comes right before the removal: the service keeps a refused user in its memory only, for 10 minutes.
const parkUser = async (user: string, io: OpsIo): Promise<boolean> => {
  const path = opsSocket(io.env);
  const asked = await askOps(path, `close ${user}\n`);
  if (asked.kind !== 'line') {
    if (asked.kind === 'lost') {
      // The service may have taken that close and end it after the wait: undo that. The release does nothing
      // when the service never got the close.
      await askOps(path, `release ${user}\n`);
      throw new Error(
        'refused: the data service gave no answer on the ops socket; nothing was removed'
      );
    }
    if (await serviceLive(io.env))
      throw new Error(
        'refused: the data service answers on its port or is not proven stopped, and nothing is on the ops socket; stop it first (see docs)'
      );
    return false;
  }
  if (!asked.text.startsWith('closed')) {
    // The service keeps the user refused until a release: undo that, since nothing is removed.
    await askOps(path, `release ${user}\n`);
    throw new Error(
      `refused: the data service did not close the handles of ${user} (${asked.text.slice(6)})`
    );
  }
  return true;
};

export const deleteUser = async (dataDir: string, user: string, flags: Flags, io: OpsIo) => {
  const dir = userDir(dataDir, user);
  const rows = await rowsOf(io.env, opsLog(io.env));
  try {
    refuseDelete(flags, Boolean(rows));
    const old = await oldRepoOf(dataDir, flags, io);
    // The walk of the folder only reads, and it can be long: it comes first. Nothing goes before the close, so
    // each refusal of the command leaves the user as it was, and the removal starts right after the close.
    // A part that is gone after its listing counts 0 and is not printed (the walk of ops-tree.ts).
    const walk = async () => {
      const found = await realDir(dir);
      const listed = found ? await leaves(dir, 3) : [];
      const parts = await Promise.all(
        listed.map(async (p): Promise<Part | undefined> =>
          (await realDir(p)) ? { p, bytes: await treeBytes(p) } : undefined
        )
      );
      const kept = parts.filter((p): p is Part => p !== undefined);
      return {
        found,
        parts: kept.map((c) => c.p),
        sizes: kept.map((c) => c.bytes),
        total: found ? await treeBytes(dir) : 0,
      };
    };
    let report = await walk();
    const parked = await parkUser(user, io);
    // A success keeps the mark: a token minted before the delete lives 5 minutes, the mark 10.
    let removed = false;
    try {
      // The close refuses the new calls of the user only: a call that passed the guard can still make the
      // folder of a user who had none. After the close the user is quiet: walk once more and go by that.
      // The walk sits in this try, so each way out sends the release.
      if (!report.found && parked) report = await walk();
      // The rows go first: when one database fails, the files stay, and the command says it. One line by
      // table, as the table ends: a stop on a later table keeps the lines of the tables before.
      const count = (c: Count) =>
        io.stderr.write(`postgres removed ${c.place}/${c.table}: ${c.rows} rows\n`);
      if (rows && !flags['files-only']) await rows.remove(user, count);
      // The line of postgres comes before an early end too: a user with rows can have no folder.
      const pgLine = !rows ? PG_LINE : flags['files-only'] && rows.places.length ? KEPT_LINE : '';
      if (!report.found) {
        io.stderr.write(`no files of ${user}\n${pgLine}`);
      } else if (await realDir(dir)) {
        // The removal of the folder: one that is gone after the walk counts 0 and prints nothing. Any other
        // error stops the command.
        await rm(dir, { recursive: true, force: true });
        const rel = (p: string) => relative(resolve(dataDir), p);
        report.parts.forEach((p, i) =>
          io.stderr.write(`removed ${rel(p)} ${report.sizes[i]} bytes\n`)
        );
        io.stderr.write(`removed ${user} ${report.total} bytes in all\n`);
      }
      if (pgLine && report.found) io.stderr.write(pgLine);
      removed = true;
    } finally {
      if (parked && !removed) await askOps(opsSocket(io.env), `release ${user}\n`);
    }
    if (old) await dropFromOldRepo(old, user, io);
  } finally {
    await rows?.end();
  }
};

// delete-migration parks each holder of the database by way of the running service, and releases it at the end.
const serviceOf = (io: OpsIo): MigrationService => ({
  park: (user) => parkUser(user, io),
  release: async (user) => {
    await askOps(opsSocket(io.env), `release ${user}\n`);
  },
});

const dispatch = (positionals: string[], flags: Flags, io: OpsIo) => {
  const [command, first = '', second = '', third = ''] = positionals;
  const dataDir = io.env['AGENTAGE_DATA_DIR'] ?? '/data';
  if (command === 'export-user') return exportUser(dataDir, first, io);
  if (command === 'delete-user') return deleteUser(dataDir, first, flags, io);
  if (command === 'snapshot') return snapshot(dataDir, io);
  if (command === 'split-git') return splitGit(dataDir, flags, io);
  if (command === 'delete-migration')
    return deleteMigration(dataDir, [first, second, third], flags, io, serviceOf(io));
  throw new Error(`refused: unknown command ${command ?? '(none)'}`);
};

// The options of split-git are read for every command, so they are refused for the others before anything
// runs, with the text of an unknown option, as parseArgs reports one. --dry-run also serves delete-migration.
const ONLY_SPLIT_GIT = ['copy', 'back-sync', 'from', 'ext'] as const;

const unknownOption = (name: string) =>
  `Unknown option '--${name}'. To specify a positional argument starting with a '-', place it ` +
  `at the end of the command after '--', as in '-- "--${name}"`;

const refuseOptionsOfSplitGit = (command: string | undefined, flags: Flags): void => {
  if (command === 'split-git') return;
  const also = command === 'delete-migration' ? [] : (['dry-run'] as const);
  const own = command === 'delete-user' ? (['copy', 'back-sync'] as const) : ONLY_SPLIT_GIT;
  for (const name of [...also, ...own])
    if (flags[name] !== undefined) throw new Error(unknownOption(name));
};

// The operator commands (spec 3.2): run in the image, never an HTTP route; exit 0 only when done.
export const runOps = async (argv: string[], io: OpsIo): Promise<number> => {
  try {
    const options = {
      yes: { type: 'boolean' },
      'files-only': { type: 'boolean' },
      'dry-run': { type: 'boolean' },
      copy: { type: 'boolean' },
      'back-sync': { type: 'boolean' },
      from: { type: 'string' },
      ext: { type: 'string' },
    } as const;
    const read = parseArgs({ args: argv, options, allowPositionals: true });
    const [command] = read.positionals;
    // snapshot and split-git take no positional, delete-migration three, the others one (the user).
    const most =
      command === 'snapshot' || command === 'split-git'
        ? 1
        : command === 'delete-migration'
          ? 4
          : 2;
    if (read.positionals.length > most)
      throw new Error(`refused: unexpected argument ${read.positionals.at(-1)}`);
    refuseOptionsOfSplitGit(command, read.values);
    return (await dispatch(read.positionals, read.values, io)) ?? 0;
  } catch (err) {
    io.stderr.write(`${err instanceof Error ? err.message : String(err)}\n${USAGE}`);
    return 1;
  }
};
