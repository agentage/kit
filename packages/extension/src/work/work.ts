import { lstatSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';
import { fail } from '../envelope/envelope.js';

// The work folder of an own worker service: a fixed-size volume the estate mounts.
export const WORK_DIR_ENV = 'AGENTAGE_WORK_DIR';
// Where a container mounts it: the estate and `up --docker` use the same path.
export const WORK_ROOT = '/work';

// The same folder name rule as the data service (user ids, database and repo names).
export const WORK_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export interface Work {
  // The real path of the work folder.
  readonly root: string;
  // A path under the root; each segment matches WORK_SEGMENT.
  path(...segments: string[]): string;
}

const rootOf = (dir: string | undefined): string => {
  if (!dir) throw fail('UNAVAILABLE', `${WORK_DIR_ENV} is not set: this part has no work folder`);
  let root: string | undefined;
  try {
    root = realpathSync(dir);
  } catch {
    root = undefined;
  }
  if (!root || !statSync(root).isDirectory())
    throw fail('UNAVAILABLE', `the work folder ${WORK_DIR_ENV} is not an existing folder`);
  return root;
};

const LINK_OUT = 'a work path leads out of the work folder through a link';

// lstat, not exists: a dangling link counts, else a later mkdir would follow it out.
const present = (path: string): boolean => {
  try {
    return lstatSync(path, { throwIfNoEntry: false }) !== undefined;
  } catch (err) {
    // Below a file: go up, so a link to an outside file is still FORBIDDEN first.
    if ((err as NodeJS.ErrnoException).code === 'ENOTDIR') return false;
    throw fail('FORBIDDEN', 'a part of the work path cannot be read');
  }
};

// The deepest part that exists must resolve inside the root, so a link never leads out of it.
const insideRoot = (root: string, target: string): void => {
  let at = target;
  while (at !== root && !present(at)) at = dirname(at);
  let real: string;
  try {
    real = realpathSync(at);
  } catch {
    throw fail('FORBIDDEN', LINK_OUT);
  }
  if (real !== root && !real.startsWith(root + sep)) throw fail('FORBIDDEN', LINK_OUT);
  if (at !== target && !statSync(real).isDirectory())
    throw fail('CONFLICT', 'a part of the work path is a file, not a folder');
};

export const workPathIn = (dir: string | undefined, segments: readonly string[]): string => {
  const root = rootOf(dir);
  for (const segment of segments)
    if (typeof segment !== 'string' || !WORK_SEGMENT.test(segment))
      throw fail(
        'VALIDATION_ERROR',
        `work path segment ${JSON.stringify(segment)}: ${WORK_SEGMENT}`
      );
  const target = join(root, ...segments);
  insideRoot(root, target);
  return target;
};

// A path under the work folder that AGENTAGE_WORK_DIR names, read at each call.
export const workPath = (...segments: string[]): string =>
  workPathIn(process.env[WORK_DIR_ENV], segments);

const notWorker = (part: string) =>
  fail('FORBIDDEN', `ctx.work is for the worker part only, not ${part}`);

// ctx.work: the worker part's work folder; any other part throws on use.
export const workOf = (part: string, dir: string | undefined): Work => {
  if (part !== 'worker')
    return Object.freeze({
      get root(): string {
        throw notWorker(part);
      },
      path: () => {
        throw notWorker(part);
      },
    });
  return Object.freeze({
    get root() {
      return rootOf(dir);
    },
    path: (...segments: string[]) => workPathIn(dir, segments),
  });
};
