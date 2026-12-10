import { lstat, readdir, rmdir, unlink } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
import { type Writable } from 'node:stream';
import { DatabaseSync } from 'node:sqlite';
import { type Env } from './config.js';
import { MIGRATION_NAME } from './migration-files.js';
import { assertPlainDir } from './migration-store.js';
import { serviceLive } from './ops-socket.js';
import { realDir } from './ops-tree.js';
import { globalSqlitePath, migrationsPath, SEGMENT, sqlitePath } from './sqlite-path.js';

// ops delete-migration: the last stored migration file of one SQLite database goes, so that the extension
// can post a corrected set. A stored file is final (the migrate route answers 409 to the same name with
// other content), and a file that fails in each database of the users blocks each open of them, for the
// extension cannot replace it. Only the last file goes: PRAGMA user_version counts the files that ran and
// names none of them.

type OpsIo = { env: Env; stdout: Writable; stderr: Writable };
type Flags = { yes?: boolean; 'dry-run'?: boolean };

// The command parks each holder of the database through the service, and releases it at the end.
export type MigrationService = {
  park: (user: string) => Promise<boolean>;
  release: (user: string) => Promise<void>;
};

// A text of the service or of the store, with the prefix of the operator commands.
const refused = (err: unknown): never => {
  throw new Error(`refused: ${(err as Error).message}`);
};

// The folder of the stored files. The rule of the names gives a refusal with the prefix of the commands.
const folderOf = (dataDir: string, ext: string, name: string): string => {
  try {
    return migrationsPath(dataDir, { ext, name });
  } catch (err) {
    throw refused(err);
  }
};

// True only for a plain file: a link in its place is not one, and is never followed.
const plainFile = async (path: string): Promise<boolean> => {
  const stat = await lstat(path).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'ENOENT') throw err;
    return undefined;
  });
  return stat?.isFile() ?? false;
};

// The stored files, in the order of the names. A stray entry is refused: the reader of the service
// refuses the whole folder while it is there, so each open of the database fails.
const storedIn = async (dir: string, ext: string, name: string): Promise<string[]> => {
  const entries = await readdir(dir, { withFileTypes: true });
  const stray = entries.find((e) => !(e.isFile() && MIGRATION_NAME.test(e.name)));
  if (stray)
    throw new Error(
      `refused: ${stray.name} is not a stored migration file, and the service refuses the folder of ${ext} and ${name} while it is there`
    );
  return entries.map((e) => e.name).sort();
};

// PRAGMA user_version counts the files that ran in one database. The open is read only, and the close is
// its own: an error of the read stops the command.
const versionOf = (file: string): number => {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    return Number(
      (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
    );
  } finally {
    db.close();
  }
};

// The databases of the extension and name that hold the set: _global, and the database of each user that
// has one. A holder is named by its folder.
const holdersOf = async (dataDir: string, ext: string, name: string): Promise<string[]> => {
  const held = (await plainFile(globalSqlitePath(dataDir, { ext, name }))) ? ['_global'] : [];
  const subs = (await readdir(resolve(dataDir), { withFileTypes: true }))
    .filter((e) => e.isDirectory() && SEGMENT.test(e.name))
    .map((e) => e.name)
    .sort();
  for (const sub of subs)
    if (await plainFile(sqlitePath(dataDir, { sub, ext, name }))) held.push(sub);
  return held;
};

// The named file must be stored, and the last one. The same text at the first look and at the second, right
// before the removal: a file that lands meanwhile refuses the command too.
const lastCheck = (stored: string[], file: string, ext: string, name: string): void => {
  if (!stored.includes(file))
    throw new Error(`refused: ${file} is not stored for ${ext} and ${name}`);
  const last = stored.at(-1) ?? '';
  if (last !== file)
    throw new Error(
      `refused: ${file} is not the last stored migration: ${last} is; remove that one first`
    );
};

// A staging folder of a post of migrations, or one that a crash left: the service removes those at its
// start only, so the command refuses while one is there.
const noStaging = async (dir: string, ext: string): Promise<void> => {
  const entries = await readdir(join(dir, '..'), { withFileTypes: true });
  if (entries.some((e) => e.isDirectory() && e.name.startsWith('.stage-')))
    throw new Error(
      `refused: a post of migrations is in flight for ${ext}, or a crash left its staging folder; the service removes it at its start`
    );
};

export const deleteMigration = async (
  dataDir: string,
  [ext = '', name = '', file = '']: string[],
  flags: Flags,
  io: OpsIo,
  service: MigrationService
): Promise<void> => {
  if ([flags.yes, flags['dry-run']].filter(Boolean).length !== 1)
    throw new Error('refused: delete-migration needs --yes or --dry-run');
  // The names first: migrationsPath validates the two, and only a name of a migration file goes on.
  const dir = folderOf(dataDir, ext, name);
  if (!MIGRATION_NAME.test(file))
    throw new Error(`refused: ${file} is not a name of a migration file (NNN-name.sql)`);
  if (!(await realDir(dir)))
    throw new Error(`refused: no stored migration of ${ext} for the database ${name}`);
  await assertPlainDir(dataDir, [ext, name]).catch(refused);
  const stored = await storedIn(dir, ext, name);
  lastCheck(stored, file, ext, name);
  const at = stored.indexOf(file);
  const holders = await holdersOf(dataDir, ext, name);
  const listed = new Set(holders);
  const bytes = (await lstat(join(dir, file))).size;
  const rel = relative(resolve(dataDir), join(dir, file));
  const fileOf = (holder: string) =>
    holder === '_global'
      ? globalSqlitePath(dataDir, { ext, name })
      : sqlitePath(dataDir, { sub: holder, ext, name });

  // The version of each holder. A value over the place of the file says that the file ran in that database.
  const versions = async () => {
    for (const holder of holders) {
      const n = versionOf(fileOf(holder));
      if (n > at)
        throw new Error(
          `refused: ${file} ran in the database of ${holder}; remove nothing, and post a new migration instead`
        );
      io.stderr.write(`${holder} user_version ${n}\n`);
    }
  };

  // The second look, before `would remove` in the dry run and right before the removal: the file must
  // still be the last one, no staging folder may be there, and no holder may have appeared meanwhile.
  const secondLook = async (): Promise<void> => {
    lastCheck(await storedIn(dir, ext, name), file, ext, name);
    await noStaging(dir, ext);
    const late = (await holdersOf(dataDir, ext, name)).find((h) => !listed.has(h));
    if (late)
      throw new Error(
        `refused: the database of ${late} was made during the run, and nothing was read of it; run the command again`
      );
  };

  // The global database has no user to park: the service must be stopped for it, in the dry run too.
  if (holders.includes('_global') && (await serviceLive(io.env)))
    throw new Error(
      `refused: the global database of ${ext} and ${name} cannot be closed while the service runs; stop the data service first`
    );

  // The dry run reads the versions of the holders and says what would go. It parks nobody, and its verdict
  // is the one of the real run.
  if (flags['dry-run']) {
    await versions();
    await secondLook();
    io.stderr.write(`would remove ${rel} (${bytes} bytes), the last of ${stored.length} files\n`);
    return;
  }

  // Refused before the parks: no user is parked for a staging refusal that was known at the start.
  await noStaging(dir, ext);
  const parked: string[] = [];
  try {
    // The holders are parked in turn; the ones that the service closed come into the list.
    for (const holder of holders)
      if (holder !== '_global' && (await service.park(holder))) parked.push(holder);
    // The read comes after the parks: no handle of the service can run the file in the meantime.
    await versions();
    // The second look, with the holders parked, right before the removal.
    await secondLook();
    await unlink(join(dir, file));
    // The folder of the database goes with its last file, when no stored file keeps it. This listing refuses
    // nothing: the removal is done, and an entry that lands now is a case for the next run.
    const kept = (await readdir(dir, { withFileTypes: true })).some(
      (e) => e.isFile() && MIGRATION_NAME.test(e.name)
    );
    if (!kept)
      await rmdir(dir).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== 'ENOTEMPTY') throw err;
      });
    io.stderr.write(`removed ${rel} ${bytes} bytes\n`);
  } finally {
    // Each way out from here releases the parked holders.
    for (const holder of parked) await service.release(holder);
  }
};
