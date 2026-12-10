import { chmod, rm } from 'node:fs/promises';
import { connect, createServer, type Socket } from 'node:net';
import { type Log } from '@agentage/extension/internal';
import { type Env } from './config.js';
import { type Deleting } from './deleting.js';

// The channel of the operator commands to the running service: one line in, one line out. The commands run in
// the container of the service (docker exec), so the socket is a file of mode 0600 and never a TCP port.
const MAX = 128;
const LINE = /^(close|release) ([A-Za-z0-9][A-Za-z0-9_-]{0,63})\r?\n$/;
const USAGE = 'error usage: close <user> | release <user>';

const answer = (users: Deleting, log: Log, line: string): string | Promise<string> => {
  const [, verb, sub] = LINE.exec(line) ?? [];
  if (!verb || !sub) return USAGE;
  log.info('data.ops', { verb, user: sub });
  if (verb === 'release') return (users.release(sub), `released ${sub}`);
  return users.close(sub).then(
    () => `closed ${sub}`,
    (err: unknown) => `error ${err instanceof Error ? err.message : 'no reason given'}`
  );
};

export const listenOps = async (path: string, users: Deleting, log: Log) => {
  await rm(path, { force: true });
  const live = new Set<Socket>();
  const server = createServer((socket: Socket) => {
    live.add(socket);
    socket.on('close', () => void live.delete(socket));
    socket.on('error', () => undefined);
    let text = '';
    socket.on('data', (chunk: Buffer) => {
      text += chunk.toString('utf8');
      const end = text.indexOf('\n');
      if (end < 0) return void (text.length > MAX && socket.destroy());
      socket.removeAllListeners('data');
      const say = (line: string) => void socket.end(`${line}\n`);
      void Promise.resolve(answer(users, log, text.slice(0, end + 1))).then(say);
    });
  });
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(path, () => (server.off('error', fail), done()));
  });
  await chmod(path, 0o600);
  return async () => {
    for (const socket of live) socket.destroy();
    await new Promise<void>((done) => server.close(() => done()));
    await rm(path, { force: true });
  };
};

// `none`: no service on that socket. `lost`: a service is there and gave no line: it may hold the user.
export type OpsAnswer = { kind: 'none' } | { kind: 'lost' } | { kind: 'line'; text: string };

const ASK_MS = 45_000;

// `line` ends with a newline: the service answers a line only, so any other text would wait for the whole time.
export const askOps = (path: string, line: string, waitMs = ASK_MS): Promise<OpsAnswer> =>
  new Promise((done, refuse) => {
    if (!line.endsWith('\n'))
      return void refuse(new Error('askOps: the line must end with a newline'));
    const socket = connect(path);
    let [text, settled] = ['', false];
    const end = (answer: OpsAnswer) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      done(answer);
    };
    socket.setTimeout(waitMs, () => end({ kind: 'lost' }));
    socket.on('error', (err: NodeJS.ErrnoException) =>
      end({ kind: ['ENOENT', 'ECONNREFUSED'].includes(err.code ?? '') ? 'none' : 'lost' })
    );
    // The line goes, the write side stays open: the server ends the connection after its answer.
    socket.on('connect', () => socket.write(line));
    socket.on('data', (chunk: Buffer) => (text += chunk.toString('utf8')));
    socket.on('end', () => end(text ? { kind: 'line', text: text.trimEnd() } : { kind: 'lost' }));
    socket.on('close', () => end({ kind: 'lost' }));
  });

// The port check beside the socket. Fail closed: only a refused connection proves that no service holds
// the files.
export const serviceLive = async (env: Env): Promise<boolean> => {
  const port = env['PORT'] ?? '8080';
  if (!/^\d{1,5}$/.test(port)) return true;
  try {
    await fetch(`http://127.0.0.1:${port}/health`, { signal: AbortSignal.timeout(2000) });
    return true;
  } catch (err) {
    return (err as { cause?: { code?: string } }).cause?.code !== 'ECONNREFUSED';
  }
};
