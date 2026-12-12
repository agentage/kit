import { randomBytes } from 'node:crypto';
import { type Dirent, existsSync } from 'node:fs';
import { mkdir, readdir, readFile, realpath, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { ExtensionIdSchema } from '@agentage/extension/internal';
import { MAX_REF, REF } from './git-body.js';
import {
  configText,
  DEFAULT_REPO,
  gitHome,
  MAX_REFS,
  MAX_REPOS,
  namedRepo,
  namedRepos,
} from './git-repo.js';
import { type OpsIo } from './ops-commands.js';
import { backSync } from './ops-split-git-back.js';
import { gitIn, realDir } from './ops-tree.js';
import { SEGMENT } from './sqlite-path.js';

// ops split-git (spec section 12.2): the data of memory from one shared bare repo into a repo of each user. The
// old repo comes from a bind. Its refs/vaults/<u>/<v>/heads/* and .../conflicts/* go to the named repo <v> of the
// git database `vaults` of the user. Its refs/users/<u>/state goes to refs/heads/main of the repo of the git
// database `state`. <u> is the token sub, as in the data folder.
const VAULTS = 'vaults';
const STATE = 'state';
export const OLD =
  /^refs\/(?:vaults\/([^/]+)\/([^/]+)\/(heads|conflicts)\/(.+)|users\/([^/]+)\/state)$/;
// The value of each ref as a copy leaves a repo, in the repo itself. The guard of the copy reads it: a ref
// moves or goes only when the last copy wrote its value. An export and a snapshot hold refs and objects only,
// so a repo that comes back from one has no file.
const LEDGER = 'split-git.json';
export const [LISTED, SHORT] = [50, 12];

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
export type SplitFlags = {
  from?: string;
  ext?: string;
  'dry-run'?: boolean;
  copy?: boolean;
  'back-sync'?: boolean;
};
type Refs = Map<string, string>;

// One read holds at most 256 MiB of ref lines: a shared repo of all users goes over the 1 MiB default.
const LIST_BYTES = 256 * 1024 * 1024;

// Git refuses a repo of another user. The old repo is the bind of a store of another user, and a run as
// root reads the repos of the data folder. Each command on a repo marks that repo as safe, and that one.
// Git matches the entry with the real path of the repo, so the entry is that path.
export const SAFE = async (repo: string): Promise<string[]> => {
  const real = await realpath(repo).catch(() => repo);
  return ['-c', `safe.directory=${real}`];
};

// The refs of a repo now, "<sha> <ref>" by line; the warnings of git go to the operator. A test gives a
// smaller cap in bytes.
export const refs = async (repo: string, io: OpsIo, max = LIST_BYTES): Promise<string[]> => {
  let out: string;
  try {
    out = await gitIn(
      repo,
      [...(await SAFE(repo)), '-C', repo, 'for-each-ref', '--format=%(objectname) %(refname)'],
      max,
      io.stderr
    );
  } catch (err) {
    if ((err as { code?: string }).code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
      throw new Error(`refused: ${repo} has more refs than one read holds`);
    throw err;
  }
  return out.split('\n').filter(Boolean);
};

// The refs of the kit that a repo holds now, ref to sha.
const nowOf = async (repo: string, io: OpsIo): Promise<Refs> =>
  new Map(
    (await refs(repo, io))
      .filter((l) => /^([0-9a-f]+) refs\/(heads|conflicts)\//.test(l))
      .map((l) => l.split(' ') as [string, string])
      .map(([sha, ref]) => [ref, sha])
  );
const aimOf = (plan: Plan) =>
  new Map(plan.targets.map((t) => [t.repo, new Map(t.moves.map((m) => [m.to, m.sha]))] as const));
const same = (a: Refs, b: ReadonlyMap<string, string>) =>
  a.size === b.size && [...a].every(([ref, sha]) => b.get(ref) === sha);

// The rule of the kit on one old ref of a vault: why it is refused, or undefined. The copy and the back-sync
// (ops-split-git-back.ts) read the same rule, so each one writes what the other one admits.
export const vaultWhy = (
  ref: string,
  user: string,
  vault: string,
  to: string,
  name: string
): string | undefined =>
  !SEGMENT.test(user)
    ? `user ${user} is not a user id of the data folder`
    : !SEGMENT.test(vault)
      ? `vault ${vault} is not a repo name of the kit`
      : to.length > MAX_REF || !REF.test(to) || /\.\.|\.lock$|\.$/.test(name)
        ? `${ref} is not a ref name of the kit`
        : undefined;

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
    const why = vaultWhy(ref, user, vault, to, name);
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

// One line by user for the report of a dry run.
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

const report = (plan: Plan, more: Record<string, unknown> = {}) =>
  `${JSON.stringify(
    {
      ...plan.counts,
      leftOutRefs: plan.leftOutRefs,
      over: plan.over,
      ...more,
      byUser: byUser(plan),
      refused: plan.refused,
    },
    null,
    1
  )}\n`;

// The entries of a folder that the listing of the split goes through. The folder is a real folder or is not
// there, and no entry with the name of a user or of a repo is a link. A link in the place of the folder of a user,
// or of the folder of a named repo, hid the repos under it from the listing: the back-sync pushed nothing of them
// and said nothing. The copy refuses the same link on the way to each repo of its plan.
const through = async (dir: string): Promise<Dirent[]> => {
  if (!(await realDir(dir))) return [];
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const entry of entries)
    if (entry.isSymbolicLink() && SEGMENT.test(entry.name))
      throw new Error(`refused: ${join(dir, entry.name)} is a symbolic link`);
  return entries;
};

// The repos of the split that are on the data folder: the repo of `state` and each named repo of `vaults`.
export const splitRepos = async (dataDir: string, ext: string): Promise<string[]> => {
  const root = resolve(dataDir);
  const tops = (await through(root))
    .filter((e) => e.isDirectory() && SEGMENT.test(e.name))
    .map((e) => e.name)
    .sort();
  const found: string[] = [];
  for (const user of tops) {
    const git = join(root, user, ext, 'git');
    for (const dir of [join(root, user, ext), git, join(git, VAULTS)]) await through(dir);
    if (existsSync(join(git, STATE, DEFAULT_REPO))) found.push(join(git, STATE, DEFAULT_REPO));
    for (const vault of await namedRepos(join(git, VAULTS)))
      found.push(join(git, VAULTS, vault, DEFAULT_REPO));
  }
  return found;
};

// A bare repo with the config of the service (ensureRepo), made beside and renamed in.
const makeRepo = async (repo: string) => {
  if (existsSync(repo)) return;
  const temp = `${repo}.new-${randomBytes(6).toString('hex')}`;
  await mkdir(dirname(repo), { recursive: true, mode: 0o700 });
  try {
    await gitIn(repo, ['init', '--quiet', '--bare', '--template=', '--initial-branch=main', temp]);
    await writeFile(join(temp, 'config'), configText(), { mode: 0o600 });
    await rename(temp, repo);
  } catch (error) {
    await rm(temp, { recursive: true, force: true });
    // The folder of a named repo goes when nothing is in it, so it does not count as a repo.
    await rmdir(dirname(repo)).catch(() => undefined);
    throw error;
  }
};

// A ledger is an object of ref name to sha; anything else is not one.
const SHA = /^[0-9a-f]{40}$/;
const isLedger = (value: unknown): value is Record<string, string> =>
  typeof value === 'object' &&
  value !== null &&
  !Array.isArray(value) &&
  Object.values(value).every((sha) => typeof sha === 'string' && SHA.test(sha));

// The ledger of a repo: what the last copy wrote, or nothing for a repo that no copy made. Only a missing file
// is no ledger. A file that is not a list of ref values, a folder in its place, or a file that cannot be read
// is refused with the name of the repo, before any write. The back-sync reads it too (ops-split-git-back.ts).
export const ledgerOf = async (repo: string): Promise<Record<string, string>> => {
  const notLedger = () => new Error(`refused: ${repo}: ${LEDGER} is not a ledger`);
  const text = await readFile(join(repo, LEDGER), 'utf8').catch((err: unknown) => {
    if ((err as { code?: unknown } | null)?.code === 'ENOENT') return undefined;
    throw notLedger();
  });
  if (text === undefined) return {};
  let read: unknown;
  try {
    read = JSON.parse(text);
  } catch {
    throw notLedger();
  }
  if (!isLedger(read)) throw notLedger();
  return read;
};

// Whether the ledger is the wanted list, ref for ref and value for value.
const ledgerHas = (ledger: Record<string, string>, want: Refs): boolean =>
  Object.keys(ledger).length === want.size && [...want].every(([ref, sha]) => ledger[ref] === sha);

// The ledger goes in through a temp file beside it and a rename, so a stop during the write leaves the old file.
const writeLedger = async (repo: string, refs: Refs): Promise<void> => {
  const file = join(repo, LEDGER);
  const temp = `${file}.new-${randomBytes(6).toString('hex')}`;
  await writeFile(temp, `${JSON.stringify(Object.fromEntries(refs))}\n`, { mode: 0o600 });
  await rename(temp, file);
};

// The refspec of one kind of moves: the old prefix onto the prefix of the kit, or the one ref of the state.
const specOf = (t: Target, kind: Kind) =>
  t.vault === undefined
    ? `+refs/users/${t.user}/state:refs/heads/main`
    : `+refs/vaults/${t.user}/${t.vault}/${kind}/*:refs/${kind}/*`;

// What is not as the plan wants: a ref of a repo of the plan with another value, one missing or one extra.
// A repo of the split that the plan no longer names is stale, not a difference: the copy removes its refs,
// and a named repo its folder.
export const differencesOf = async (
  plan: Plan,
  dataDir: string,
  ext: string,
  io: OpsIo
): Promise<{ different: string[]; stale: string[] }> => {
  const aim = aimOf(plan);
  const at = relative.bind(null, resolve(dataDir));
  const different: string[] = [];
  const stale: string[] = [];
  for (const repo of new Set([...aim.keys(), ...(await splitRepos(dataDir, ext))])) {
    const now = existsSync(repo) ? await nowOf(repo, io) : new Map<string, string>();
    const want = aim.get(repo);
    if (want === undefined) {
      if (now.size) stale.push(`${at(repo)}: ${now.size} refs`);
      continue;
    }
    for (const ref of new Set([...want.keys(), ...now.keys()]))
      if (want.get(ref) !== now.get(ref))
        different.push(
          `${at(repo)} ${ref}: ${now.get(ref)?.slice(0, SHORT) ?? 'none'}, the old repo has ${want.get(ref)?.slice(0, SHORT) ?? 'no such ref'}`
        );
  }
  return { different: different.sort(), stale: stale.sort() };
};

// The rule of the guard on one ref of one repo: a value is right when the old repo has it now, or when the
// last copy wrote it. Anything else refuses, and nothing of that repo is written.
const refuseUnwritten = (
  repo: string,
  ref: string,
  sha: string,
  at: (path: string) => string
): never => {
  throw new Error(
    `refused: ${ref} of ${at(repo)} holds ${sha.slice(0, SHORT)}, which no copy of split-git wrote: the cut is done, or another hand wrote there`
  );
};

// No link on the way to a repo, as for the folder of a user in export-user: through a link the copy would
// write into the folder of another user or outside the data folder. Each folder of the path that is there is
// checked; a missing one ends the check, and the copy makes the folders from there.
export const refuseLinks = async (root: string, repo: string): Promise<void> => {
  let path = root;
  for (const part of relative(root, repo).split(sep)) {
    path = join(path, part);
    if (!(await realDir(path))) return;
  }
};

// The guard on one repo, at each read of a run. It gives the refs that the repo holds. A ref that the repo
// holds has the value that the old repo has now, or the value that the last copy wrote. The repo holds each ref
// that the last copy wrote and that the old repo still has: one that went after the cut must not come back.
// `want` is what the old repo has now for the repo, and nothing for a repo that it no longer feeds.
const guard = async (
  repo: string,
  want: ReadonlyMap<string, string>,
  io: OpsIo,
  at: (path: string) => string
): Promise<Refs> => {
  const ledger = await ledgerOf(repo);
  const now = await nowOf(repo, io);
  for (const [ref, sha] of now)
    if (want.get(ref) !== sha && ledger[ref] !== sha) refuseUnwritten(repo, ref, sha, at);
  for (const ref of Object.keys(ledger))
    if (now.get(ref) === undefined && want.has(ref))
      throw new Error(
        `refused: ${at(repo)} no longer holds ${ref}, which the last copy wrote: the cut is done, or another hand wrote there`
      );
  return now;
};

// Outside the data folder by real paths: a link out of it that points into it does not pass. realpath of
// a missing folder falls back to the text, and the check of the bare repo refuses a missing path after.
// A path leaves the folder only as `..`, under `..`, or from another root: `..old.git` is inside.
export const refuseInsideData = async (from: string, root: string): Promise<void> => {
  const [realFrom, realRoot] = await Promise.all([
    realpath(from).catch(() => from),
    realpath(root).catch(() => root),
  ]);
  const rel = relative(realRoot, realFrom);
  if (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
    throw new Error('refused: the old repo is inside the data folder');
};

export const splitGit = async (dataDir: string, flags: SplitFlags, io: OpsIo): Promise<number> => {
  // One of --copy and --back-sync; --dry-run is allowed with either, and alone it is the dry run of the copy.
  if (!flags['dry-run'] && !flags.copy && !flags['back-sync'])
    throw new Error('refused: give one of --dry-run, --copy or --back-sync');
  if (flags.copy && flags['back-sync'])
    throw new Error('refused: give --copy or --back-sync, not both');
  if (!flags.from) throw new Error('refused: --from <the bare repo of the old store> is needed');
  if (!flags.ext) throw new Error('refused: --ext <the id of the extension> is needed');
  const [from, ext, root] = [resolve(flags.from), flags.ext, resolve(dataDir)];
  // The rule of the kit for an extension id, as for the folder of the data service: the repos go under it.
  if (!SEGMENT.test(ext) || !ExtensionIdSchema.safeParse(ext).success)
    throw new Error('refused: the extension id is not an id of the kit');
  await refuseInsideData(from, root);
  if (!existsSync(join(from, 'HEAD'))) throw new Error(`refused: ${from} is not a bare repo`);
  const lines = await refs(from, io);
  // The way back of the cut: the refs of the repos of the split go into the old repo (ops-split-git-back.ts).
  if (flags['back-sync']) return backSync(dataDir, ext, from, lines, Boolean(flags['dry-run']), io);
  const plan = planOf(dataDir, ext, lines);
  if (flags['dry-run']) {
    io.stdout.write(report(plan));
    return plan.refused.length || plan.over.length ? 1 : 0;
  }
  // Nothing is written with a refused name or a target over a limit of the kit: the dry run is the report of
  // what the operator settles first. The service takes no push to a repo over its limit of refs.
  const settled = (n: number, noun: string, rest: string) =>
    `refused: ${n} ${noun}${n === 1 ? '' : 's'} ${rest}: run --dry-run`;
  if (plan.refused.length)
    throw new Error(settled(plan.refused.length, 'ref', 'with a name that the kit refuses'));
  if (plan.over.length)
    throw new Error(settled(plan.over.length, 'target', 'over a limit of the kit'));
  // The copy removes each repo that the old repo no longer feeds. With an old repo that is empty, or that of
  // another host, no repo of the plan is on this data folder: refuse here, before the check and before
  // anything goes.
  const held = await splitRepos(dataDir, ext);
  const withLedger = held.filter((repo) => existsSync(join(repo, LEDGER)));
  const one = withLedger.length === 1;
  if (withLedger.length && !plan.targets.some((t) => existsSync(t.repo)))
    throw new Error(
      `refused: the old repo feeds no repo that is on the data folder, and ${withLedger.length} repo${one ? '' : 's'} of the split hold${one ? 's' : ''} a ledger`
    );
  const aim = aimOf(plan);
  const at = (path: string) => relative(resolve(dataDir), path);
  // No link on the way to a repo that the copy writes or cleans, before the first write.
  for (const repo of new Set([...held, ...plan.targets.map((t) => t.repo)]))
    await refuseLinks(root, repo);
  // A ref that moves or goes may do so only when the last copy wrote its value. After the cut the extension
  // writes there, and an old ref must not take the place of a newer one. The check comes before the first write.
  const none = new Map<string, string>();
  const named = (repo: string) => basename(dirname(dirname(repo))) === VAULTS;
  for (const repo of held) {
    await guard(repo, aim.get(repo) ?? none, io, at);
    // The folder of a named repo that the old repo no longer feeds and that no copy made stays: the copy
    // removes what it wrote, nothing else.
    if (named(repo) && !aim.has(repo) && !existsSync(join(repo, LEDGER)))
      throw new Error(
        `refused: ${at(repo)} was not made by a copy of split-git: the cut is done, or another hand made it`
      );
  }
  let copies = 0;
  for (const t of plan.targets) {
    const want = aim.get(t.repo)!;
    // A repo that is as the old repo has it now needs no git call. The ledger comes back when it is missing
    // or holds something else: the copy can have died before it wrote the file.
    if (existsSync(t.repo) && same(await nowOf(t.repo, io), want)) {
      if (!ledgerHas(await ledgerOf(t.repo), want)) await writeLedger(t.repo, want);
      continue;
    }
    await makeRepo(t.repo);
    // The repo is read again right before its write: a ref that a service wrote after the first check is
    // caught here, on the refs that this read holds.
    await guard(t.repo, want, io, at);
    const specs = [...new Set(t.moves.map((m) => specOf(t, m.kind)))];
    await gitIn(t.repo, [
      ...(await SAFE(t.repo)),
      '-C',
      t.repo,
      'fetch',
      '--quiet',
      '--no-tags',
      // The service never makes a FETCH_HEAD file, and the copy does not make one either.
      '--no-write-fetch-head',
      `file://${from}`,
      ...specs,
    ]);
    // A ref that the old repo no longer has goes, among the refs that the read after the fetch holds.
    for (const ref of (await nowOf(t.repo, io)).keys())
      if (!want.has(ref))
        await gitIn(t.repo, [...(await SAFE(t.repo)), '-C', t.repo, 'update-ref', '-d', ref]);
    // The ledger holds what the repo holds now: the fetch can bring a value that is newer than the plan.
    await writeLedger(t.repo, await nowOf(t.repo, io));
    copies++;
    io.stderr.write(`copied ${at(t.repo)}: ${want.size} refs\n`);
  }
  // A repo of the split that the old repo no longer feeds loses its refs, and a named repo its folder, as the
  // drop route does. The rule of the guard holds for the refs that this read holds too. A repo is named and
  // counted only when a ref or its folder went.
  let removed = 0;
  for (const repo of held) {
    if (aim.has(repo)) continue;
    const now = await guard(repo, none, io, at);
    const folderGone = named(repo);
    let refsGone = 0;
    for (const ref of now.keys()) {
      await gitIn(repo, [...(await SAFE(repo)), '-C', repo, 'update-ref', '-d', ref]);
      refsGone++;
    }
    if (folderGone) await rm(dirname(repo), { recursive: true, force: true });
    // A repo that keeps its folder gets an empty ledger when its ledger still names a ref: the file says
    // what the copy left, so its refs can come back from the old repo with no refusal. That covers a run
    // that stopped between the removal of the refs and the write of the ledger.
    if (!folderGone && (refsGone || Object.keys(await ledgerOf(repo)).length))
      await writeLedger(repo, none);
    if (refsGone || folderGone) {
      removed++;
      io.stderr.write(`removed ${at(repo)}: ${refsGone} refs\n`);
    }
  }
  // The old repo may have changed while the copy ran. A second read tells: after the cut, a run ends with 0.
  const again = planOf(dataDir, ext, await refs(from, io));
  const { different, stale } = await differencesOf(again, dataDir, ext, io);
  // A ref with a name that the kit refuses, or a target over a limit, that came during the copy counts too.
  different.push(...again.refused.map(({ ref, why }) => `${ref}: ${why}`), ...again.over);
  io.stdout.write(
    report(plan, {
      copies,
      differences: different.length,
      different: different.slice(0, LISTED),
      stale: stale.slice(0, LISTED),
      removed,
    })
  );
  io.stderr.write(
    different.length
      ? `${different.length} differences: the old repo changed during the copy, or a write failed; run again\n`
      : `copied ${copies} repos: 0 differences\n`
  );
  return different.length ? 1 : 0;
};
