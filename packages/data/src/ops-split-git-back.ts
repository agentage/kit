import { relative, resolve, sep } from 'node:path';
import { MAX_REF, REF } from './git-body.js';
import { type OpsIo } from './ops-commands.js';
import { ledgerOf, LISTED, OLD, SHORT, splitRepos } from './ops-split-git.js';
import { gitIn } from './ops-tree.js';
import { SEGMENT } from './sqlite-path.js';

// ops split-git --back-sync (spec 12.2, step G4): the way back of the cut. The refs of the repos of the split
// go back into the old shared repo, so the old image serves the extension again. The repos of the split are
// only read; the old repo is written, and it never loses a ref.

type Kind = 'heads' | 'conflicts' | 'state';
type Refs = Map<string, string>;
type Push = { repo: string; specs: string[] };

// The value of each ref of the old repo, from the lines of the one read.
const oldRefs = (lines: string[]): Refs => {
  const refs: Refs = new Map();
  for (const line of lines) {
    const [sha = '', ref = ''] = line.split(' ');
    if (ref) refs.set(ref, sha);
  }
  return refs;
};

// All the refs of a repo of the split, ref to sha: a tag or another ref with no place in the old layout is
// counted too, so nothing of the repo is missed.
const listed = async (repo: string, io: OpsIo): Promise<Refs> =>
  new Map(
    (
      await gitIn(
        repo,
        ['-C', repo, 'for-each-ref', '--format=%(objectname) %(refname)'],
        undefined,
        io.stderr
      )
    )
      .split('\n')
      .filter(Boolean)
      .map((l) => l.split(' ') as [string, string])
      .map(([sha, ref]) => [ref, sha])
  );

// The old ref of a new one, or undefined when the old layout has no place for it.
const oldRefOf = (
  user: string,
  vault: string | undefined,
  n: string
): { o: string; kind: Kind; to: string; tail: string } | undefined => {
  if (vault === undefined)
    return n === 'refs/heads/main'
      ? { o: `refs/users/${user}/state`, kind: 'state', to: '', tail: '' }
      : undefined;
  const m = /^refs\/(heads|conflicts)\/(.+)$/.exec(n);
  if (!m) return undefined;
  const kind: Kind = m[1] === 'conflicts' ? 'conflicts' : 'heads';
  const tail = m[2] ?? '';
  return {
    o: `refs/vaults/${user}/${vault}/${kind}/${tail}`,
    kind,
    to: `refs/${kind}/${tail}`,
    tail,
  };
};

// The rule of the copy on the names of one old ref of a vault: why the kit refuses it, or undefined.
const vaultWhy = (
  o: string,
  user: string,
  vault: string,
  to: string,
  tail: string
): string | undefined =>
  !SEGMENT.test(user)
    ? `user ${user} is not a user id of the data folder`
    : !SEGMENT.test(vault)
      ? `vault ${vault} is not a repo name of the kit`
      : to.length > MAX_REF || !REF.test(to) || /\.\.|\.lock$|\.$/.test(tail)
        ? `${o} is not a ref name of the kit`
        : undefined;

// The user and the vault of a repo of the split, from the path that splitRepos built:
// <u>/<ext>/git/state/repo.git, or <u>/<ext>/git/vaults/<v>/repo.git.
const ownerOf = (root: string, repo: string): { user: string; vault?: string } => {
  const parts = relative(root, repo).split(sep);
  if (parts.length === 5 && parts[3] === 'state') return { user: parts[0] ?? '' };
  if (parts.length === 6 && parts[3] === 'vaults')
    return { user: parts[0] ?? '', vault: parts[4] ?? '' };
  throw new Error(`refused: ${repo} is not a repo of the split`);
};

export const backSync = async (
  dataDir: string,
  ext: string,
  from: string,
  lines: string[],
  dryRun: boolean,
  io: OpsIo
): Promise<number> => {
  const olds = oldRefs(lines);
  const root = resolve(dataDir);
  const at = (path: string) => relative(root, path);
  const kinds: Record<Kind, number> = { heads: 0, conflicts: 0, state: 0 };
  const users = new Set<string>();
  const held = new Set<string>();
  const pushes: Push[] = [];
  const keptRefs: string[] = [];
  const leftOutRefs: string[] = [];
  const refused: { ref: string; why: string }[] = [];
  let [vaults, same, kept, leftOut] = [0, 0, 0, 0];
  for (const repo of await splitRepos(dataDir, ext)) {
    const owner = ownerOf(root, repo);
    users.add(owner.user);
    if (owner.vault !== undefined) vaults++;
    const ledger = await ledgerOf(repo);
    const specs: string[] = [];
    for (const [n, v] of await listed(repo, io)) {
      const m = oldRefOf(owner.user, owner.vault, n);
      if (!m) {
        leftOut++;
        if (leftOutRefs.length < LISTED) leftOutRefs.push(n);
        continue;
      }
      const why =
        owner.vault === undefined
          ? SEGMENT.test(owner.user)
            ? undefined
            : `user ${owner.user} is not a user id of the data folder`
          : vaultWhy(m.o, owner.user, owner.vault, m.to, m.tail);
      if (why) {
        refused.push({ ref: m.o, why });
        continue;
      }
      kinds[m.kind]++;
      held.add(m.o);
      const w = olds.get(m.o);
      if (w === v) {
        same++;
      } else if (w !== undefined && ledger[n] !== w) {
        // The old repo moved after the copy, or a hand wrote there: the cut is not done.
        refused.push({
          ref: m.o,
          why: `${m.o} holds ${w.slice(0, SHORT)} in the old repo, and the last copy did not write that value to ${at(repo)}: the cut is not done, or another hand wrote there`,
        });
      } else {
        // w is absent: the old repo gets a new ref. Or the ledger holds w: the old repo did not move since the copy.
        specs.push(`+${v}:${m.o}`);
      }
    }
    if (specs.length) pushes.push({ repo, specs });
  }
  // An old ref of the three forms that no new repo holds stays: the back-sync never removes a ref. One with a
  // refused name or user is not reported here; the dry run of the copy reports it.
  for (const o of olds.keys()) {
    const m = OLD.exec(o);
    if (!m) continue;
    if (m[5] !== undefined) {
      if (!SEGMENT.test(m[5])) continue;
    } else {
      const [user, vault, kind, name] = m.slice(1) as [string, string, Kind, string];
      if (vaultWhy(o, user, vault, `refs/${kind}/${name}`, name)) continue;
    }
    if (!held.has(o)) {
      kept++;
      if (keptRefs.length < LISTED) keptRefs.push(o);
    }
  }
  let pushed = 0;
  let failed: Error | undefined;
  if (dryRun) {
    pushed = pushes.reduce((n, p) => n + p.specs.length, 0);
  } else {
    // One refused move stops the command before the first push: nothing is pushed then.
    if (refused.length) throw new Error(`refused: ${refused[0]!.why}`);
    for (const p of pushes) {
      try {
        await gitIn(p.repo, [
          '-C',
          p.repo,
          'push',
          '--quiet',
          '--atomic',
          `file://${from}`,
          ...p.specs,
        ]);
      } catch (err) {
        failed = err instanceof Error ? err : new Error(String(err));
        break;
      }
      pushed += p.specs.length;
      io.stderr.write(`pushed ${at(p.repo)}: ${p.specs.length} refs to the old repo\n`);
    }
  }
  io.stdout.write(
    `${JSON.stringify(
      {
        users: users.size,
        vaults,
        heads: kinds.heads,
        conflicts: kinds.conflicts,
        state: kinds.state,
        same,
        pushed,
        kept,
        leftOut,
        dryRun,
        keptRefs,
        leftOutRefs,
        refused,
      },
      null,
      1
    )}\n`
  );
  if (failed) io.stderr.write(`${failed.message}\n`);
  io.stderr.write(
    dryRun
      ? `back-sync (dry run): ${pushed} refs to push, ${same} the same, ${kept} kept in the old repo\n`
      : `back-sync: ${pushed} refs pushed, ${same} the same, ${kept} kept in the old repo\n`
  );
  return dryRun ? (refused.length ? 1 : 0) : failed ? 1 : 0;
};
