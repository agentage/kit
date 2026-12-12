import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ExtensionIdSchema } from '@agentage/extension/internal';
import { type OpsIo } from './ops-commands.js';
import { OLD, refs, refuseInsideData, SAFE } from './ops-split-git.js';
import { gitIn } from './ops-tree.js';
import { SEGMENT } from './sqlite-path.js';

// delete-user with --from <old repo> --ext <id>: the refs of the user also go from the old shared repo of the
// split, so a rollback (split-git --back-sync) cannot bring the user back. The mapping of a ref to its user is
// OLD, the one that the copy and the back-sync read; no other ref is touched.
export type OldRepo = { path: string; ext: string };

// Before the close of the user, so each refusal leaves the user as it was. A missing repo is no refusal.
export const oldRepoOf = async (
  dataDir: string,
  flags: { from?: string; ext?: string },
  io: OpsIo
): Promise<OldRepo | undefined> => {
  if (!flags.from && !flags.ext) return undefined;
  if (!flags.from || !flags.ext) throw new Error('refused: --from and --ext come together');
  if (!SEGMENT.test(flags.ext) || !ExtensionIdSchema.safeParse(flags.ext).success)
    throw new Error('refused: the extension id is not an id of the kit');
  const path = resolve(flags.from);
  await refuseInsideData(path, resolve(dataDir));
  if (existsSync(join(path, 'HEAD'))) return { path, ext: flags.ext };
  io.stderr.write(`old repo ${path} is not there: its refs are not removed\n`);
  return undefined;
};

// The refs that the old repo holds for the user: refs/vaults/<user>/<vault>/(heads|conflicts)/..., and the state.
const refsOf = async (old: OldRepo, user: string, io: OpsIo): Promise<string[]> =>
  (await refs(old.path, io))
    .map((line) => line.split(' ')[1] ?? '')
    .filter((ref) => {
      const m = OLD.exec(ref);
      return m !== null && (m[1] ?? m[5]) === user;
    });

export const dropFromOldRepo = async (old: OldRepo, user: string, io: OpsIo): Promise<void> => {
  const git = async (...args: string[]) =>
    gitIn(old.path, [...(await SAFE(old.path)), '-C', old.path, ...args]);
  const gone = await refsOf(old, user, io);
  for (const ref of gone) await git('update-ref', '-d', ref);
  // The old repo is a rollback copy and no service writes to it: the objects of the user go with the reflogs
  // and the prune. Objects that another ref reaches stay. A second run finds no ref and still prunes.
  await git('reflog', 'expire', '--expire=now', '--all');
  await git('gc', '--quiet', '--prune=now');
  io.stderr.write(`removed ${gone.length} refs of ${user} from the old repo ${old.path}\n`);
  io.stderr.write(
    `${JSON.stringify({ audit: 'delete-user-old-repo', ext: old.ext, user, repo: old.path, refs: gone.length })}\n`
  );
};
