import { existsSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { MAX_REF, REF } from './git-body.js';
import { DEFAULT_REPO, gitHome, MAX_REFS, MAX_REPOS, namedRepo } from './git-repo.js';
import { type OpsIo } from './ops-commands.js';
import { gitIn } from './ops-tree.js';
import { SEGMENT } from './sqlite-path.js';

// ops split-git --dry-run (spec section 12.2): the data of memory from one shared bare repo into a repo of each
// user. The old repo comes from a bind. Its refs/vaults/<u>/<v>/heads/* and .../conflicts/* go to the named repo
// <v> of the git database `vaults` of the user. Its refs/users/<u>/state goes to refs/heads/main of the repo of
// the git database `state`. <u> is the token sub, as in the data folder.
const VAULTS = 'vaults';
const STATE = 'state';
const OLD = /^refs\/(?:vaults\/([^/]+)\/([^/]+)\/(heads|conflicts)\/(.+)|users\/([^/]+)\/state)$/;

type Kind = 'heads' | 'conflicts' | 'state';
type Move = { from: string; to: string; sha: string; kind: Kind };
type Target = { user: string; vault?: string; repo: string; moves: Move[] };
export type Plan = {
  targets: Target[];
  counts: {
    users: number;
    vaults: number;
    heads: number;
    conflicts: number;
    state: number;
    leftOut: number;
  };
  leftOutRefs: string[];
  over: string[];
  refused: { ref: string; why: string }[];
};
export type SplitFlags = { from?: string; ext?: string; 'dry-run'?: boolean };

// One read holds at most 256 MiB of ref lines: a shared repo of all users goes over the 1 MiB default.
const LIST_BYTES = 256 * 1024 * 1024;

// The refs of a repo now, "<sha> <ref>" by line; the warnings of git go to the operator.
const refs = async (repo: string, io: OpsIo): Promise<string[]> => {
  let out: string;
  try {
    out = await gitIn(
      repo,
      ['-C', repo, 'for-each-ref', '--format=%(objectname) %(refname)'],
      LIST_BYTES,
      io.stderr
    );
  } catch (err) {
    if ((err as { code?: string }).code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
      throw new Error('refused: the old repo has more refs than one read holds');
    throw err;
  }
  return out.split('\n').filter(Boolean);
};

// The old refs as the plan: what goes to which repo, and what the kit refuses or holds over its limits.
export const planOf = (dataDir: string, ext: string, lines: string[]): Plan => {
  const plan: Plan = {
    targets: [],
    counts: { users: 0, vaults: 0, heads: 0, conflicts: 0, state: 0, leftOut: 0 },
    leftOutRefs: [],
    over: [],
    refused: [],
  };
  const found = new Map<string, Target>();
  const target = (user: string, vault?: string): Target => {
    const at = `${user}\0${vault ?? ''}`;
    let t = found.get(at);
    if (!t) {
      const home = gitHome(dataDir, { sub: user, ext, name: vault === undefined ? STATE : VAULTS });
      t = {
        user,
        repo: vault === undefined ? join(home, DEFAULT_REPO) : namedRepo(home, vault),
        moves: [],
      };
      if (vault !== undefined) t.vault = vault;
      found.set(at, t);
      plan.targets.push(t);
    }
    return t;
  };
  for (const line of lines) {
    const [sha = '', ref = ''] = line.split(' ');
    const parts = OLD.exec(ref);
    if (!parts) {
      plan.counts.leftOut++;
      if (plan.leftOutRefs.length < 50) plan.leftOutRefs.push(ref);
      continue;
    }
    if (parts[5] !== undefined) {
      const user = parts[5];
      if (!SEGMENT.test(user)) {
        plan.refused.push({ ref, why: `user ${user} is not a user id of the data folder` });
        continue;
      }
      target(user).moves.push({ from: ref, to: 'refs/heads/main', sha, kind: 'state' });
      plan.counts.state++;
      continue;
    }
    const [user, vault, kind, name] = parts.slice(1) as [string, string, Kind, string];
    const to = `refs/${kind}/${name}`;
    const why = !SEGMENT.test(user)
      ? `user ${user} is not a user id of the data folder`
      : !SEGMENT.test(vault)
        ? `vault ${vault} is not a repo name of the kit`
        : to.length > MAX_REF || !REF.test(to) || /\.\.|\.lock$|\.$/.test(name)
          ? `${ref} is not a ref name of the kit`
          : undefined;
    if (why) {
      plan.refused.push({ ref, why });
      continue;
    }
    target(user, vault).moves.push({ from: ref, to, sha, kind });
    plan.counts[kind]++;
  }
  plan.counts.users = new Set(plan.targets.map((t) => t.user)).size;
  plan.counts.vaults = plan.targets.filter((t) => t.vault !== undefined).length;
  // The limits of the kit: one named repo holds at most MAX_REFS refs, a user at most MAX_REPOS of them.
  const named = plan.targets.filter((t) => t.vault !== undefined);
  const rel = (p: string) => relative(dataDir, p);
  for (const t of named) {
    const n = t.moves.length;
    if (n > MAX_REFS)
      plan.over.push(`${rel(t.repo)}: ${n} refs, and the kit admits ${MAX_REFS} in one repo`);
  }
  const reposByUser = new Map<string, number>();
  for (const t of named) reposByUser.set(t.user, (reposByUser.get(t.user) ?? 0) + 1);
  for (const [user, n] of reposByUser)
    if (n > MAX_REPOS)
      plan.over.push(`${user}: ${n} named repos, and the kit admits ${MAX_REPOS} for one user`);
  return plan;
};

// One line by user for the report.
const byUser = (plan: Plan): string[] => {
  const users = new Map<
    string,
    { vaults: number; heads: number; conflicts: number; state: number }
  >();
  for (const t of plan.targets) {
    const n = users.get(t.user) ?? { vaults: 0, heads: 0, conflicts: 0, state: 0 };
    if (t.vault !== undefined) n.vaults++;
    for (const m of t.moves) n[m.kind]++;
    users.set(t.user, n);
  }
  return [...users].map(
    ([user, n]) =>
      `${user} vaults=${n.vaults} heads=${n.heads} conflicts=${n.conflicts} state=${n.state}`
  );
};

const report = (plan: Plan) =>
  `${JSON.stringify(
    {
      ...plan.counts,
      leftOutRefs: plan.leftOutRefs,
      over: plan.over,
      byUser: byUser(plan),
      refused: plan.refused,
    },
    null,
    1
  )}\n`;

export const splitGit = async (dataDir: string, flags: SplitFlags, io: OpsIo): Promise<number> => {
  if (!flags['dry-run']) throw new Error('refused: give --dry-run');
  if (!flags.from) throw new Error('refused: --from <the bare repo of the old store> is needed');
  if (!flags.ext) throw new Error('refused: --ext <the id of the extension> is needed');
  const [from, ext, root] = [resolve(flags.from), flags.ext, resolve(dataDir)];
  if (!SEGMENT.test(ext)) throw new Error('refused: the extension id is not a folder name');
  // Outside the data folder by real paths: a link out of it that points into it does not pass. realpath of
  // a missing folder falls back to the text, and the check of the bare repo refuses a missing path after.
  const [realFrom, realRoot] = await Promise.all([
    realpath(from).catch(() => from),
    realpath(root).catch(() => root),
  ]);
  const rel = relative(realRoot, realFrom);
  if (rel === '' || !(rel.startsWith('..') || isAbsolute(rel)))
    throw new Error('refused: the old repo is inside the data folder');
  if (!existsSync(join(from, 'HEAD'))) throw new Error(`refused: ${from} is not a bare repo`);
  const plan = planOf(dataDir, ext, await refs(from, io));
  io.stdout.write(report(plan));
  return plan.refused.length || plan.over.length ? 1 : 0;
};
