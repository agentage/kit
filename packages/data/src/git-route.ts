import { existsSync } from 'node:fs';
import { type Request, type RequestHandler, type Response, Router } from 'express';
import * as kit from '@agentage/extension/internal';
import { closeUnread } from './body-budget.js';
import { type DataFile } from './data-file.js';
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
import { closedDoors } from './doors.js';
import { failOf } from './sql-route.js';
import { requireUser, userOf, type UserTokenDeps } from './user-token.js';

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

// upload-pack reads (read or write token), receive-pack writes (write token only).
const gitUser =
  (tokens: UserTokenDeps): RequestHandler =>
  (req, res, next) => {
    closedDoors(req);
    res.locals['gitService'] = serviceOf(req);
    const access = res.locals['gitService'] === 'git-receive-pack' ? 'write' : 'read';
    return requireUser(tokens, access)(req, res, next);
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

// The repo only from verified values: sub from the token, ext from the key, name from data.json.
const answer =
  (deps: GitDeps): RequestHandler =>
  async (req: Request, res: Response) => {
    const [{ service: key, ext }, { sub }] = [keyOf(res), userOf(res)];
    const name = String(req.params['name']);
    declaredGit(deps.file, key, name);
    const ready = await deps.ready();
    if (!ready) throw kit.fail('UNAVAILABLE', 'git does not run on this Node');
    const repo = gitRepoPath(deps.dataDir, { sub, ext, name });
    const service = res.locals['gitService'] as Service;
    const start = { ...ready, ...(service === 'git-upload-pack' && protocolOf(req)) };
    const call = { req, res, start, repo, service, deps, log: deps.log };
    await holdSlot(res, async () => {
      const free = deps.slots.take(ext);
      return run(call).finally(free);
    });
  };

// /v1/git/:name/repo.git/...: the key, a slot, the token, then git (spec 3.2, smart HTTP).
export const gitRoutes = (deps: GitDeps): Router => {
  const chain = [closeUnread, requireKey(deps.ring, 'service'), inFlight(), gitUser(deps.tokens)];
  const router = Router();
  router.get('/:name/repo.git/info/refs', ...chain, answer(deps));
  router.post('/:name/repo.git/git-upload-pack', ...chain, answer(deps));
  router.post('/:name/repo.git/git-receive-pack', ...chain, answer(deps));
  return router;
};
