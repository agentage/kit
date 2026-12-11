import { type Response } from 'express';
import { type Log } from '@agentage/extension/internal';
import { type AuditStore, writeAudit } from './audit.js';
import { type Command } from './git-body.js';
import { doorOfResponse } from './doors.js';
import { GIT_MS } from './git-pipe.js';
import { type GitStart, gitOutput } from './git-process.js';

// The one ref that a force database lets a client replace: the state of the user, in the repo of the database.
export const STATE_REF = 'refs/heads/main';
const ZERO = '0'.repeat(40);

// The one command that may run with denyNonFastForwards off: an update, never a create or a delete.
export const forcedOf = (named: unknown, commands: Command[]): Command | undefined => {
  const [only] = commands;
  const ok = named === undefined && commands.length === 1 && only?.ref === STATE_REF;
  return ok && only.old !== ZERO && only.next !== ZERO ? only : undefined;
};

export type ForcedCall = {
  res: Response;
  start: GitStart;
  repo: string;
  log: Log;
  ext: string;
  name: string;
  deps: { file: { host: string }; audit: AuditStore };
};

// After the push: the ref holds the new value and the old one is not an ancestor of it. The record has
// the user, the repo, the ref and the two ids, and no content; an admin door adds its admin, token and reason. A failed write is logged: git has answered.
export const auditForced = async (c: ForcedCall, command: Command): Promise<void> => {
  const run = (args: string[]) => gitOutput(c.start, c.repo, args, 4096, GIT_MS);
  const head = await run(['rev-parse', command.ref]);
  if (head?.trim() !== command.next) return;
  if ((await run(['merge-base', '--is-ancestor', command.old, command.next])) !== undefined) return;
  const door = doorOfResponse(c.res);
  if (door.kind === 'system') return;
  const where = {
    apphost: c.deps.file.host,
    extension: c.ext,
    database: c.name,
    type: 'git' as const,
  };
  await writeAudit(c.deps.audit, {
    ...where,
    at: new Date(),
    adminSub: door.kind === 'admin' ? door.admin : '',
    jti: door.kind === 'admin' ? door.jti : '',
    reason: door.kind === 'admin' ? door.reason : 'forced update of the state',
    targetUser: door.sub,
    op: 'force',
    route: `repo.git ${command.ref} ${command.old} ${command.next}`,
    agcid: String(c.res.locals['agcid']),
  }).catch((err) => c.log.error(err, { store: 'data-audit', op: 'force' }));
};
