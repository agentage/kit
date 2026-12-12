import { existsSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { type Request, type RequestHandler, type Response, Router } from 'express';
import * as kit from '@agentage/extension/internal';
import { type AuditStore } from './audit.js';
import { closeUnread } from './body-budget.js';
import { type DataFile } from './data-file.js';
import { type Deleting } from './deleting.js';
import { doorOf, doorOfResponse, audited } from './doors.js';
import { bodyOf, createsOf, readHead, tooLarge } from './git-body.js';
import { auditForced, forcedOf } from './git-forced.js';
import { GIT_MS, type GitCall, type GitOut, pipeGit } from './git-pipe.js';
import { type GitStart, gitOutput } from './git-process.js';
import {
  checkRepo,
  declaredGit,
  DEFAULT_REPO,
  ensureRepo,
  gitHome,
  listedRepos,
  MAX_REFS,
  MAX_REPOS,
  namedRepo,
  namedRepos,
  refCount,
  repoBytes,
} from './git-repo.js';
import { type GitSlots } from './git-slots.js';
import { keyOf, type KeyRing, requireKey } from './keys.js';
import { holdSlot, inFlight } from './limits.js';
import { failOf } from './sql-route.js';
import { type DataAccess, type UserTokenDeps } from './user-token.js';

export type GitDeps = {
  dataDir: string;
  file: DataFile;
  ring: KeyRing;
  tokens: UserTokenDeps;
  log: kit.Log;
  slots: GitSlots;
  // The capped git start, or undefined when git does not run on this Node (no git type then).
  ready: () => Promise<GitStart | undefined>;
  repoBytes: number;
  pushBytes: number;
  audit: AuditStore;
  deleting: Deleting;
};

type Service = 'git-upload-pack' | 'git-receive-pack';
// home is the folder of the git database: the quota and the one writer are counted there, over its repos.
// force: the database admits a push that is not a fast-forward (the key force of its declaration).
type Call = GitCall & {
  req: Request;
  service: Service;
  deps: GitDeps;
  home: string;
  force: boolean;
  ext: string;
  name: string;
};
const MAX_HEAD = 1024 * 1024;
const pkt = (text: string) => (text.length + 4).toString(16).padStart(4, '0') + text;

// The service from the path or from ?service= of info/refs; dumb HTTP is not served.
const serviceOf = (req: Request): Service => {
  const named = req.path.endsWith('/info/refs') ? req.query['service'] : req.path.split('/').at(-1);
  if (named !== 'git-upload-pack' && named !== 'git-receive-pack')
    throw kit.fail('VALIDATION_ERROR', 'only smart HTTP: git-upload-pack or git-receive-pack');
  return named;
};

// The service of a smart HTTP request, kept for the handler.
const gitService: RequestHandler = (req, res, next) => {
  res.locals['gitService'] = serviceOf(req);
  next();
};
const gitAccess = (req: Request): DataAccess =>
  serviceOf(req) === 'git-receive-pack' ? 'write' : 'read';
const storeAccess = (req: Request): DataAccess => (req.method === 'DELETE' ? 'write' : 'read');

// The doors of the SQL routes, after the key: a user token reads, a push or a drop needs write, and the
// door headers open the admin door, which reads and writes. The system door needs a global sqlite
// database, so it never opens on git.
const gitDoor =
  (deps: GitDeps, access: (req: Request) => DataAccess): RequestHandler =>
  async (req, res, next) => {
    await doorOf(req, res, { tokens: deps.tokens, file: deps.file, access });
    next();
  };

const missing = () => kit.fail('NOT_FOUND', 'no repo yet: push to make it', { code: 'NO_REPO' });

// The repo is made at a push. A named one only while the database has fewer than the most repos.
const ensureRepoOf = async (c: Call) => {
  if (existsSync(c.repo)) return;
  if (c.repo !== join(c.home, DEFAULT_REPO) && (await namedRepos(c.home)).length >= MAX_REPOS)
    throw tooLarge(`over ${MAX_REPOS} repos in one database`);
  await ensureRepo(c.start, c.repo);
};

// Protocol v2 only for a fetch, only from the exact header value; any other is v0.
const advertise = async (c: Call) => {
  const upload = c.service === 'git-upload-pack';
  if (!upload) await ensureRepoOf(c);
  else if (!existsSync(c.repo)) throw missing();
  await checkRepo(c.repo, false);
  const v2 = upload && c.start.protocol === 'version=2';
  const prefix = v2 ? undefined : Buffer.from(`${pkt(`# service=${c.service}\n`)}0000`);
  const args = [c.service.slice(4), '--stateless-rpc', '--advertise-refs', '.'];
  await pipeGit(c, args, {
    type: `application/x-${c.service}-advertisement`,
    ...(prefix && { prefix }),
  });
};

const outOf = (c: Call, input: GitOut['input']): GitOut => {
  if (c.req.get('content-type') !== `application/x-${c.service}-request`)
    throw kit.fail('VALIDATION_ERROR', `needs content-type application/x-${c.service}-request`);
  return { type: `application/x-${c.service}-result`, ...(input && { input }) };
};

const upload = async (c: Call) => {
  if (!existsSync(c.repo)) throw missing();
  await checkRepo(c.repo, false);
  const out = outOf(c, bodyOf(c.req, kit.REQUEST_CAPS.maxBytes));
  await pipeGit(c, ['upload-pack', '--stateless-rpc', '.'], out);
};

// How long the objects that no ref reaches stay on a database with force: twice the time of one git
// process, so a fetch that started before a push replaced the head still finds them.
const GRACE = '10.minutes.ago';

// Before a push to a database with force. The objects that a ref reaches go into one new pack with the time
// of now, so the time of a file is when its object stopped being reached, or later. What no ref reaches goes
// when it is older than the grace, or all of it with no grace. A sweep that fails is a warning: the next
// push runs it again.
const sweep = async (c: Call, grace = 'now') => {
  const runs: [string, string[]][] = [
    ['repack', ['-A', '-d', '-q', `--unpack-unreachable=${grace}`]],
    ['prune', [`--expire=${grace}`]],
  ];
  for (const [name, args] of runs)
    if ((await gitOutput(c.start, c.repo, [name, ...args], 4096, GIT_MS)) === undefined)
      c.deps.log.warn('git sweep failed', { command: name, grace });
};

// Quota before (git refuses a pack over the room left); the ref count before.
const receive = async (c: Call) => {
  const out = outOf(c, undefined);
  const fresh = !existsSync(c.repo);
  await ensureRepoOf(c);
  await checkRepo(c.repo, true);
  if (c.force && !fresh) {
    // All that no ref reaches goes when the room is under the push limit: a push must fit next to it.
    const left = c.deps.repoBytes - (await repoBytes(c.home));
    await sweep(c, left < c.deps.pushBytes ? 'now' : GRACE);
  }
  const room = c.deps.repoBytes - (await repoBytes(c.home));
  if (room <= 0) throw failOf({ code: 'QUOTA', message: 'the git database is over its size' });
  const input = bodyOf(c.req, c.deps.pushBytes + MAX_HEAD);
  const { head, commands } = await readHead(input, MAX_HEAD);
  if (commands.length === 0) return void c.res.status(200).type(out.type).end();
  const refs = await refCount(c.start, c.repo, MAX_REFS);
  if (refs === undefined || refs + createsOf(commands) > MAX_REFS)
    throw tooLarge(`over ${MAX_REFS} refs in one repo`);
  const max = `receive.maxInputSize=${Math.min(c.deps.pushBytes, room)}`;
  // The setting of each git start refuses a push that is not a fast-forward. A database with force
  // admits it for the state ref of its own repo only. The lease stays with the client: git sends the
  // advertised head as the old value of each command, with a lease and with -f alike.
  const forced = c.force ? forcedOf(c.req.params['repo'], commands) : undefined;
  const force = forced ? ['-c', 'receive.denyNonFastForwards=false'] : [];
  await pipeGit(c, ['-c', max, ...force, 'receive-pack', '--stateless-rpc', '.'], {
    ...out,
    input,
    head,
  });
  if (forced) await auditForced(c, forced);
};

// A pack can end larger than its input, so the quota is read once more. That is a warning only.
const warnOver = async (c: Call) => {
  if ((await repoBytes(c.home)) > c.deps.repoBytes) c.deps.log.warn('git repo over its quota');
};

const run = (c: Call) => {
  const info = c.req.path.endsWith('/info/refs');
  if (c.service === 'git-upload-pack') return info ? advertise(c) : upload(c);
  // One writer by database: the push and its advertisement, so that a new repo is made under the cap.
  // The lock goes when git is done: the walk of the quota after it must not hold the next push.
  const unlock = c.deps.slots.lock(c.home);
  const work = (info ? advertise(c) : receive(c)).finally(unlock);
  return info ? work : work.then(() => warnOver(c));
};

const protocolOf = (req: Request) =>
  req.get('git-protocol') === 'version=2' ? { protocol: 'version=2' } : {};

// The repo only from verified values: sub from the token or the admin door, ext from the key, name
// from data.json, and the repo of a named one from the path after the name rule. An admin call writes
// its record first, one for each HTTP request of git.
const answer =
  (deps: GitDeps): RequestHandler =>
  async (req: Request, res: Response) => {
    const [{ service: key, ext }, door] = [keyOf(res), doorOfResponse(res)];
    const name = String(req.params['name']);
    const service = res.locals['gitService'] as Service;
    // First the name: a database that git does not serve is 404, with or without a token.
    const entry = declaredGit(deps.file, key, name);
    // The name is an own git database now, so the system door cannot come here.
    if (door.kind === 'system') throw kit.fail('FORBIDDEN', 'git needs a token');
    // A repo name that is not a plain folder name is refused with no record.
    const home = gitHome(deps.dataDir, { sub: door.sub, ext, name });
    const named = req.params['repo'];
    const repo = named === undefined ? join(home, DEFAULT_REPO) : namedRepo(home, String(named));
    const ready = await deps.ready();
    if (!ready) throw kit.fail('UNAVAILABLE', 'git does not run on this Node');
    await audited(deps, req, res, {
      database: name,
      type: 'git',
      op: service,
      route: `${req.method} ${req.baseUrl}${req.path}`,
    });
    const start = { ...ready, ...(service === 'git-upload-pack' && protocolOf(req)) };
    const call = {
      req,
      res,
      start,
      repo,
      home,
      service,
      deps,
      log: deps.log,
      force: kit.isForceDatabase(entry),
      ext,
      name,
    };
    // The slot ends with the work: a delete of the user waits for a push that the caller left.
    await deps.deleting.track(door.sub, () =>
      holdSlot(res, async () => {
        const free = deps.slots.take(ext);
        try {
          return await run(call);
        } finally {
          // The lock of a push refuses before a promise exists: the slot goes all the same.
          free();
        }
      })
    );
  };

// GET /v1/git/:name: the named repos of the caller that hold a ref. DELETE /v1/git/:name/:repo: one goes,
// with its folder. Neither starts git. An admin call writes its record first. Both hold the slot of the
// call until they are done, as the git routes do: a caller that leaves does not free a drop that runs on.
const store =
  (deps: GitDeps): RequestHandler =>
  async (req: Request, res: Response) => {
    const [{ service: key, ext }, door] = [keyOf(res), doorOfResponse(res)];
    const name = String(req.params['name']);
    // First the name: a database that git does not serve is 404, with or without a token.
    declaredGit(deps.file, key, name);
    if (door.kind === 'system') throw kit.fail('FORBIDDEN', 'git needs a token');
    const home = gitHome(deps.dataDir, { sub: door.sub, ext, name });
    // The path of a repo is built for a drop only, and an empty name is refused there, with no record. So
    // the repo of the database itself cannot go through the drop (its name has a dot), and no route makes a
    // drop remove the folder of work.
    const drop = req.method === 'DELETE';
    const repo = drop ? namedRepo(home, String(req.params['repo'] ?? '')) : '';
    await audited(deps, req, res, {
      database: name,
      type: 'git',
      op: drop ? 'drop' : 'list',
      route: `${req.method} ${req.baseUrl}${req.path}`,
    });
    deps.deleting.guard(door.sub);
    await holdSlot(res, async () => {
      if (!drop)
        return void res.set('Cache-Control', 'no-store').json(kit.ok(await listedRepos(home)));
      // One writer by database: a push into another repo of it holds the folder.
      const unlock = deps.slots.lock(home);
      try {
        await rm(dirname(repo), { recursive: true, force: true });
      } finally {
        unlock();
      }
      res.status(204).end();
    });
  };

// /v1/git/:name/repo.git/... is the repo of a git database; /v1/git/:name/:repo/repo.git/... is a named
// repo of it. The key, a slot, the door, then git (spec 3.2, smart HTTP). Then the list and the drop.
export const gitRoutes = (deps: GitDeps): Router => {
  const before = [closeUnread, requireKey(deps.ring, 'service'), inFlight()];
  const chain = [...before, gitService, gitDoor(deps, gitAccess)];
  const router = Router();
  for (const at of ['', '/:repo']) {
    router.get(`/:name${at}/repo.git/info/refs`, ...chain, answer(deps));
    router.post(`/:name${at}/repo.git/git-upload-pack`, ...chain, answer(deps));
    router.post(`/:name${at}/repo.git/git-receive-pack`, ...chain, answer(deps));
  }
  const named = [...before, gitDoor(deps, storeAccess)];
  router.get('/:name', ...named, store(deps));
  router.delete('/:name/:repo', ...named, store(deps));
  return router;
};
