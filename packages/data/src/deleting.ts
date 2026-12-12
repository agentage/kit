import { sep, join, resolve } from 'node:path';
import * as kit from '@agentage/extension/internal';
import { SEGMENT } from './sqlite-path.js';
import { type PoolInput, type SqlitePool } from './sqlite-pool.js';

// A user that an operator command parks (ops delete-user and ops delete-migration, over the ops socket): the
// service refuses each call of that user and closes its sqlite handles. That lasts until the command releases
// the user. When the command dies, the time limit ends it: a token of the user lives 5 minutes at most.
const [TTL_MS, WAIT_MS, STEP_MS] = [10 * 60_000, 40_000, 50];
// One call holds a handle for 30 s at most (POOL_LIMITS.callMs).
const RESERVED = ['_global', '_migrations'];

const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));

export type Deleting = {
  is(sub: string): boolean;
  // Throws UNAVAILABLE for a user that is parked. The text names no command: the service knows the close and
  // not the command that sent it.
  guard(sub: string): void;
  // The guard, then the work as one call in flight of the user: close() waits until it settles.
  track<T>(sub: string, work: () => Promise<T>): Promise<T>;
  // Marks the user, then closes each handle of that user. Answers when the last handle and the last call are gone.
  close(sub: string): Promise<void>;
  release(sub: string): void;
};

export type DeletingTimes = { ttlMs: number; waitMs: number };

export const createDeleting = (
  pool: Pick<SqlitePool, 'invalidate' | 'held'>,
  dataDir: string,
  times: Partial<DeletingTimes> = {}
): Deleting => {
  const ttlMs = times.ttlMs ?? TTL_MS;
  const waitMs = times.waitMs ?? WAIT_MS;
  const users = new Map<string, NodeJS.Timeout>();
  const flying = new Map<string, number>();
  const is = (sub: string) => users.has(sub);
  const release = (sub: string) => {
    clearTimeout(users.get(sub));
    users.delete(sub);
  };
  const ownOf = (sub: string) => {
    const folder = `${join(resolve(dataDir), sub)}${sep}`;
    return (input: PoolInput) => input.file.startsWith(folder);
  };
  const close = async (sub: string) => {
    if (!SEGMENT.test(sub) || RESERVED.includes(sub))
      throw new Error(`refused: "${sub}" is not a user id`);
    release(sub);
    users.set(sub, setTimeout(() => release(sub), ttlMs).unref());
    const own = ownOf(sub);
    const end = Date.now() + waitMs;
    // A call that waits for room can open a handle after the first pass: each pass marks it too.
    do {
      await pool.invalidate(own);
      if (pool.held(own) === 0 && !flying.get(sub)) return;
      await sleep(STEP_MS);
    } while (Date.now() < end);
    if (flying.get(sub)) throw new Error(`calls of user ${sub} are still running`);
    throw new Error(`the handles of user ${sub} are still in use`);
  };
  const guard = (sub: string) => {
    if (is(sub))
      throw kit.fail(
        'UNAVAILABLE',
        `the data of user ${sub} is not available during an operator command; try again later`
      );
  };
  const track = async <T>(sub: string, work: () => Promise<T>): Promise<T> => {
    guard(sub);
    flying.set(sub, (flying.get(sub) ?? 0) + 1);
    try {
      return await work();
    } finally {
      const left = (flying.get(sub) ?? 1) - 1;
      if (left > 0) flying.set(sub, left);
      else flying.delete(sub);
    }
  };
  return { is, guard, track, close, release };
};
