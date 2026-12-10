import { existsSync } from 'node:fs';
import { type Request, type RequestHandler, type Response, Router } from 'express';
import * as kit from '@agentage/extension/internal';
import { type AuditStore } from './audit.js';
import { closeUnread } from './body-budget.js';
import { type DataFile } from './data-file.js';
import { type Deleting } from './deleting.js';
import { doorOf, doorOfResponse, audited } from './doors.js';
import { bodyOf, createsOf, readHead, tooLarge } from './git-body.js';
import { type GitCall, type GitOut, pipeGit } from './git-pipe.js';
import { type GitStart } from './git-process.js';
import {
  checkRepo,
  declaredGit,
  ensureRepo,
  gitRepoPath,
  refCount,
  repoBytes,
} from './git-repo.js';
import { type GitSlots } from './git-slots.js';
import { keyOf, type KeyRing, requireKey } from './keys.js';
import { holdSlot, inFlight } from './limits.js';
import { failOf } from './sql-route.js';
import { type UserTokenDeps } from './user-token.js';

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
type Call = GitCall & { req: Request; service: Service; deps: GitDeps };
const [MAX_REFS, MAX_HEAD] = [1000, 1024 * 1024];
const pkt = (text: string) => (text.length + 4).toString(16).padStart(4, '0') + text;

// The service from the path or from ?service= of info/refs; dumb HTTP is not served.
const serviceOf = (req: Request): Service => {
  const named = req.path.endsWith('/info/refs') ? req.query['service'] : req.path.split('/').at(-1);
  if (named !== 'git-upload-pack' && named !== 'git-receive-pack')
    throw kit.fail('VALIDATION_ERROR', 'only smart HTTP: git-upload-pack or git-receive-pack');
  return named;
};

// The doors of the SQL routes, after the key: a user token reads, receive-pack needs write, and the
// door headers open the admin door, which reads and writes. The system door needs a global sqlite
// database, so it never opens on git.
const gitDoor =
  (deps: GitDeps): RequestHandler =>
  async (req, res, next) => {
    const service = serviceOf(req);
    res.locals['gitService'] = service;
    const access = () => (service === 'git-receive-pack' ? 'write' : 'read');
    await doorOf(req, res, { tokens: deps.tokens, file: deps.file, access });
    next();
  };

const missing = () => kit.fail('NOT_FOUND', 'no repo yet: push to make it', { code: 'NO_REPO' });

// Protocol v2 only for a fetch, only from the exact header value; any other is v0.
const advertise = async (c: Call) => {
  const upload = c.service === 'git-upload-pack';
  if (!upload) await ensureRepo(c.start, c.repo);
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

// Quota before (git refuses a pack over the room left) and after; the ref count before.
const receive = async (c: Call) => {
  const out = outOf(c, undefined);
  await ensureRepo(c.start, c.repo);
  await checkRepo(c.repo, true);
  const room = c.deps.repoBytes - (await repoBytes(c.repo));
  if (room <= 0) throw failOf({ code: 'QUOTA', message: 'the repo is over its size' });
  const input = bodyOf(c.req, c.deps.pushBytes + MAX_HEAD);
  const { head, commands } = await readHead(input, MAX_HEAD);
  if (commands.length === 0) return void c.res.status(200).type(out.type).end();
  const refs = await refCount(c.start, c.repo, MAX_REFS);
  if (refs === undefined || refs + createsOf(commands) > MAX_REFS)
    throw tooLarge(`over ${MAX_REFS} refs in one repo`);
  const max = `receive.maxInputSize=${Math.min(c.deps.pushBytes, room)}`;
  await pipeGit(c, ['-c', max, 'receive-pack', '--stateless-rpc', '.'], { ...out, input, head });
  if ((await repoBytes(c.repo)) > c.deps.repoBytes) c.deps.log.warn('git repo over its quota');
};

const run = (c: Call) => {
  if (c.req.path.endsWith('/info/refs')) return advertise(c);
  if (c.service === 'git-upload-pack') return upload(c);
  const unlock = c.deps.slots.lock(c.repo);
  return receive(c).finally(unlock);
};

const protocolOf = (req: Request) =>
  req.get('git-protocol') === 'version=2' ? { protocol: 'version=2' } : {};

// The repo only from verified values: sub from the token or the admin door, ext from the key, name
// from data.json. An admin call writes its record first, one for each HTTP request of git.
const answer =
  (deps: GitDeps): RequestHandler =>
  async (req: Request, res: Response) => {
    const [{ service: key, ext }, door] = [keyOf(res), doorOfResponse(res)];
    const name = String(req.params['name']);
    const service = res.locals['gitService'] as Service;
    // First the name: a database that git does not serve is 404, with or without a token.
    declaredGit(deps.file, key, name);
    // The name is an own git database now, so the system door cannot come here.
    if (door.kind === 'system') throw kit.fail('FORBIDDEN', 'git needs a token');
    const ready = await deps.ready();
    if (!ready) throw kit.fail('UNAVAILABLE', 'git does not run on this Node');
    await audited(deps, req, res, {
      database: name,
      type: 'git',
      op: service,
      route: `${req.method} ${req.baseUrl}${req.path}`,
    });
    deps.deleting.guard(door.sub);
    const repo = gitRepoPath(deps.dataDir, { sub: door.sub, ext, name });
    const start = { ...ready, ...(service === 'git-upload-pack' && protocolOf(req)) };
    const call = { req, res, start, repo, service, deps, log: deps.log };
    await holdSlot(res, async () => {
      const free = deps.slots.take(ext);
      return run(call).finally(free);
    });
  };

// /v1/git/:name/repo.git/...: the key, a slot, the door, then git (spec 3.2, smart HTTP).
export const gitRoutes = (deps: GitDeps): Router => {
  const chain = [closeUnread, requireKey(deps.ring, 'service'), inFlight(), gitDoor(deps)];
  const router = Router();
  router.get('/:name/repo.git/info/refs', ...chain, answer(deps));
  router.post('/:name/repo.git/git-upload-pack', ...chain, answer(deps));
  router.post('/:name/repo.git/git-receive-pack', ...chain, answer(deps));
  return router;
};
