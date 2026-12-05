import { createServer, type AddressInfo, type Socket } from 'node:net';

export type Answer = (sql: string) => Buffer | undefined;

interface Handlers {
  answer: Answer | undefined;
  startup: (params: Record<string, string>) => void;
  query: (sql: string) => void;
}

interface Session {
  pending: Buffer;
  started: boolean;
}

export interface FakePg {
  env: { AGENTAGE_STORE_URL: string };
  startup: Promise<Record<string, string>>;
  queried: Promise<string>;
  seen: string[];
  connections(): number;
  drop(): void;
  close(): Promise<void>;
}

const frame = (type: string, body: Buffer | string): Buffer => {
  const data = Buffer.from(body);
  const head = Buffer.alloc(5);
  head.write(type);
  head.writeInt32BE(data.length + 4, 1);
  return Buffer.concat([head, data]);
};

const READY = frame('Z', 'I');
const HELLO = Buffer.concat([frame('R', Buffer.alloc(4)), READY]);
export const done = Buffer.concat([frame('C', 'OK\0'), READY]);
export const errorReply = (code: string, message: string): Buffer =>
  Buffer.concat([frame('E', `SERROR\0C${code}\0M${message}\0\0`), READY]);

// The startup message has no type byte (length first); every later message starts with one.
const take = (s: Session): Buffer | undefined => {
  const at = s.started ? 1 : 0;
  if (s.pending.length < at + 4) return undefined;
  const size = at + s.pending.readInt32BE(at);
  if (s.pending.length < size) return undefined;
  const message = s.pending.subarray(0, size);
  s.pending = s.pending.subarray(size);
  return message;
};

const paramsOf = (startup: Buffer): Record<string, string> => {
  const words = startup.subarray(8).toString().split('\0');
  const pairs = words.flatMap((word, i) => (i % 2 === 0 && word ? [[word, words[i + 1]]] : []));
  return Object.fromEntries(pairs) as Record<string, string>;
};

const reply = (h: Handlers, s: Session, message: Buffer): Buffer | undefined => {
  if (!s.started) {
    s.started = true;
    h.startup(paramsOf(message));
    return h.answer ? HELLO : undefined;
  }
  if (message.toString('latin1', 0, 1) !== 'Q') return undefined;
  const sql = message.subarray(5, -1).toString();
  h.query(sql);
  return h.answer?.(sql);
};

const serve = (socket: Socket, h: Handlers): void => {
  const s: Session = { pending: Buffer.alloc(0), started: false };
  socket.on('error', () => undefined);
  socket.on('data', (chunk) => {
    s.pending = Buffer.concat([s.pending, Buffer.from(chunk)]);
    for (let message = take(s); message; message = take(s)) {
      const out = reply(h, s, message);
      if (out) socket.write(out);
    }
  });
};

// A postgres that trusts anyone; without `answer` it never ends the handshake.
export const fakePostgres = async (answer?: Answer): Promise<FakePg> => {
  const startup = Promise.withResolvers<Record<string, string>>();
  const queried = Promise.withResolvers<string>();
  const sockets = new Set<Socket>();
  const seen: string[] = [];
  const query = (sql: string) => void (seen.push(sql), queried.resolve(sql));
  const handlers: Handlers = { answer, startup: startup.resolve, query };
  const server = createServer((socket) => void (sockets.add(socket), serve(socket, handlers)));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `postgres://u:p@127.0.0.1:${(server.address() as AddressInfo).port}/db`;
  const close = () => {
    for (const socket of sockets) socket.destroy();
    return new Promise<void>((resolve) => server.close(() => resolve()));
  };
  return {
    env: { AGENTAGE_STORE_URL: url },
    startup: startup.promise,
    queried: queried.promise,
    seen,
    connections: () => sockets.size,
    drop: () => sockets.forEach((socket) => socket.destroy()),
    close,
  };
};
