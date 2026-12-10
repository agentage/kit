import { type Router } from 'express';
import { type AuditStore, NO_AUDIT_STORE } from './audit.js';
import { type Deleting } from './deleting.js';
import { type DataParts } from './app.js';
import { type GitStart, prepareGit } from './git-process.js';
import { gitRoutes } from './git-route.js';
import { createGitSlots, type GitSlots } from './git-slots.js';
import { type UserTokenDeps } from './user-token.js';

export type GitParts = { slots: GitSlots; ready: () => Promise<GitStart | undefined> };

const found = (memoryMb: number, log: DataParts['log']) => {
  const start = prepareGit(memoryMb).catch(() => undefined);
  void start.then((ok) => ok || log.warn('git does not run: the git type is not served'));
  return () => start;
};

// git --version through the capped start, once: when it fails the git type is UNAVAILABLE, SQL still serves.
export const gitOf = (
  parts: DataParts,
  tokens: UserTokenDeps,
  more: Partial<GitParts> = {},
  audit: AuditStore = NO_AUDIT_STORE,
  deleting: Deleting
): Router => {
  const { config, file, log } = parts;
  const extensions = new Set(Object.values(file.services).map((s) => s.ext)).size;
  const slots = more.slots ?? createGitSlots(config.git.processes, extensions);
  const ready = more.ready ?? found(config.git.memoryMb, log);
  const { repoBytes, pushBytes } = config.git;
  return gitRoutes({
    ...parts,
    dataDir: config.dataDir,
    tokens,
    slots,
    ready,
    repoBytes,
    pushBytes,
    audit,
    deleting,
  });
};
