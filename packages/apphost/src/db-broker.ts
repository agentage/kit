import { join } from 'node:path';
import {
  DB_MESSAGE,
  type DbOutcome,
  DbRequestSchema,
  type DbRequest,
  type DatabaseMode,
  type Executor,
  type ExecutorOf,
  hasAuthorizer,
  processExecutor,
  REQUEST_CAPS,
  sizeOf,
} from '@agentage/extension/internal';

const paramCount = (params: DbRequest['params']) =>
  params === undefined ? 0 : Array.isArray(params) ? params.length : Object.keys(params).length;

const overCap = (req: DbRequest, who: Who): DbOutcome | undefined => {
  const counts = [req.params, ...(req.steps ?? []).map((step) => step.params)].map(paramCount);
  if (sizeOf(req) > REQUEST_CAPS.maxBytes)
    return no('TOO_LARGE', `database ${req.name}: the call is over ${REQUEST_CAPS.maxBytes} bytes`);
  if (Math.max(0, ...counts) > REQUEST_CAPS.maxParams)
    return no('TOO_LARGE', `database ${req.name}: more than ${REQUEST_CAPS.maxParams} params`);
  if (who.inFlight >= REQUEST_CAPS.maxInFlight)
    return no(
      'BUSY',
      `database ${req.name}: ${REQUEST_CAPS.maxInFlight} calls are open: wait for one`
    );
  return undefined;
};

// What one child may open, by the name its ctx.db() takes: fixed by the manifests at its launch.
export interface BrokerTarget {
  owner: string;
  name: string;
  mode: DatabaseMode;
  ownerDir: string;
  // A global database lives in the _global folder, not in the user's.
  global?: boolean;
}

export type BrokerTargets = Record<string, BrokerTarget>;

// The fork IPC channel of one child (a ChildProcess).
export interface BrokerChannel {
  send(message: unknown, callback: (err: Error | null) => void): unknown;
  on(event: 'message', listener: (message: unknown) => void): unknown;
  off(event: 'message', listener: (message: unknown) => void): unknown;
}

export interface Broker {
  // The child is known by the channel its message came on, never by a field of the message.
  attach(id: string, targets: BrokerTargets, channel: BrokerChannel): () => Promise<void>;
  // Before a remove deletes the owner's files: its handles close, and none opens until it starts again.
  closeOwner(owner: string): Promise<void>;
  close(): Promise<void>;
}

export interface BrokerOptions {
  configDir: string;
  timeoutMs: number;
  executor?: ExecutorOf;
  // Whether node:sqlite here refuses ATTACH: without it no sealed child gets a database (D125.6).
  authorizer?: () => Promise<boolean>;
  node?: string;
  // The daemon's one user, read at each open: a sign-in changes it.
  user?: () => string | undefined;
}

// One attach of one child: a swap's new child has its own handles, the old one's close alone.
interface Who {
  id: string;
  session: string;
  inFlight: number;
}

interface Open {
  owner: string;
  session: string;
  executor: Executor;
}

const no = (
  code:
    'NO_AUTHORIZER' | 'UNDECLARED' | 'UNAVAILABLE' | 'TIMEOUT' | 'BAD_SQL' | 'TOO_LARGE' | 'BUSY',
  message: string
): DbOutcome => ({
  ok: false,
  code,
  message,
});

const noAuthorizer = (name: string, node: string) =>
  no(
    'NO_AUTHORIZER',
    `database ${name}: the daemon runs Node ${node}; a sealed part opens a database only when the daemon runs Node 24.10 or later`
  );

interface State {
  o: Required<BrokerOptions>;
  open: Map<string, Open>;
  gone: Set<string>;
}

const executorFor = (s: State, who: Who, target: BrokerTarget, key: string): Executor => {
  const found = s.open.get(key);
  if (found) return found.executor;
  const dataDir = join(s.o.configDir, 'data');
  const { owner, name, mode, ownerDir, global } = target;
  const user = s.o.user();
  const place = { dataDir, ownerId: owner, ownerDir, name, mode, global };
  const executor = s.o.executor(user === undefined ? place : { ...place, user });
  s.open.set(key, { owner, session: who.session, executor });
  return executor;
};

const timed = (s: State, key: string, run: Promise<DbOutcome>, name: string) => {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<DbOutcome>((resolve) => {
    timer = setTimeout(() => {
      void dropKey(s, key);
      resolve(
        no('TIMEOUT', `database ${name}: no answer in ${s.o.timeoutMs} ms; the call was stopped`)
      );
    }, s.o.timeoutMs);
  });
  return Promise.race([run, late]).finally(() => clearTimeout(timer));
};

const dropKey = async (s: State, key: string) => {
  const one = s.open.get(key);
  s.open.delete(key);
  await one?.executor.close();
};

const outcomeFor = async (s: State, who: Who, targets: BrokerTargets, req: DbRequest) => {
  if (!(await s.o.authorizer())) return noAuthorizer(req.name, s.o.node);
  const target = Object.hasOwn(targets, req.name) ? targets[req.name] : undefined;
  if (!target)
    return no('UNDECLARED', `database ${req.name}: ${who.id} declares no such database or use`);
  if (s.gone.has(target.owner))
    return no('UNAVAILABLE', `database ${req.name}: ${target.owner} is not installed`);
  const key = `${who.session}\u0000${req.name}`;
  const { op, sql, params, steps } = req;
  return timed(s, key, executorFor(s, who, target, key).call({ op, sql, params, steps }), req.name);
};

const answer = (channel: BrokerChannel, id: number, outcome: DbOutcome) =>
  channel.send({ type: DB_MESSAGE, id, ...outcome }, () => undefined);

// A call that does not parse still gets an answer when its id does, so the child never waits.
const badRequest = (channel: BrokerChannel, msg: unknown) => {
  const id = (msg as { id?: unknown }).id;
  if (typeof id === 'number' && Number.isInteger(id) && id >= 0)
    answer(channel, id, no('BAD_SQL', 'the database call is not valid: name, op, sql, params'));
};

const listenerOf =
  (s: State, who: Who, targets: BrokerTargets, channel: BrokerChannel) => (msg: unknown) => {
    if ((msg as { type?: unknown } | null)?.type !== DB_MESSAGE) return;
    const req = DbRequestSchema.safeParse(msg);
    if (!req.success) return badRequest(channel, msg);
    const refused = overCap(req.data, who);
    if (refused) return void answer(channel, req.data.id, refused);
    who.inFlight++;
    void outcomeFor(s, who, targets, req.data).then((outcome) => {
      who.inFlight--;
      answer(channel, req.data.id, outcome);
    });
  };

const once = <T>(fn: () => Promise<T>) => {
  let got: Promise<T> | undefined;
  return () => (got ??= fn());
};

const dropWhere = async (s: State, match: (one: Open) => boolean) => {
  const keys = [...s.open].filter(([, one]) => match(one)).map(([key]) => key);
  await Promise.all(keys.map((key) => dropKey(s, key)));
};

const attacher = (s: State) => {
  let attaches = 0;
  return (id: string, targets: BrokerTargets, channel: BrokerChannel) => {
    const who = { id, session: `${id}#${++attaches}`, inFlight: 0 };
    s.gone.delete(id);
    const listener = listenerOf(s, who, targets, channel);
    channel.on('message', listener);
    return async () => {
      channel.off('message', listener);
      await dropWhere(s, (one) => one.session === who.session);
    };
  };
};

// The daemon's side of ctx.db() for its sealed children (D125.6): one process per open handle.
export const createBroker = (options: BrokerOptions): Broker => {
  const o = {
    executor: processExecutor(),
    authorizer: once(hasAuthorizer),
    node: process.versions.node,
    user: () => undefined,
    ...options,
  };
  const s: State = { o, open: new Map(), gone: new Set() };
  const closeOwner = async (owner: string) => {
    s.gone.add(owner);
    await dropWhere(s, (one) => one.owner === owner);
  };
  return { attach: attacher(s), closeOwner, close: () => dropWhere(s, () => true) };
};
