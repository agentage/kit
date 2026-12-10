import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { REF } from './git-body.js';
import { DEFAULT_REPO, gitHome, namedRepo } from './git-repo.js';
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
  refused: { ref: string; why: string }[];
};
export type SplitFlags = { from?: string; ext?: string; 'dry-run'?: boolean };

// The refs of a repo now, "<sha> <ref>" by line.
const refs = (repo: string) =>
  gitIn(repo, ['-C', repo, 'for-each-ref', '--format=%(objectname) %(refname)']).then((out) =>
    out.split('\n').filter(Boolean)
  );

// The old refs as the plan: what goes to which repo, and what the kit refuses.
export const planOf = (dataDir: string, ext: string, lines: string[]): Plan => {
  const plan: Plan = {
    targets: [],
    counts: { users: 0, vaults: 0, heads: 0, conflicts: 0, state: 0, leftOut: 0 },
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
        : !REF.test(to) || /\.\.|\.lock$|\.$/.test(name)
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
  `${JSON.stringify({ ...plan.counts, byUser: byUser(plan), refused: plan.refused }, null, 1)}\n`;

export const splitGit = async (dataDir: string, flags: SplitFlags, io: OpsIo): Promise<number> => {
  if (!flags['dry-run']) throw new Error('refused: give --dry-run');
  if (!flags.from) throw new Error('refused: --from <the bare repo of the old store> is needed');
  if (!flags.ext) throw new Error('refused: --ext <the id of the extension> is needed');
  const [from, ext, root] = [resolve(flags.from), flags.ext, resolve(dataDir)];
  if (!SEGMENT.test(ext)) throw new Error('refused: the extension id is not a folder name');
  if (from === root || from.startsWith(`${root}/`))
    throw new Error('refused: the old repo is inside the data folder');
  if (!existsSync(join(from, 'HEAD'))) throw new Error(`refused: ${from} is not a bare repo`);
  const plan = planOf(dataDir, ext, await refs(from));
  io.stdout.write(report(plan));
  return plan.refused.length ? 1 : 0;
};
