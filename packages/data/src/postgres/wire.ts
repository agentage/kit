import type pg from 'pg';
import { REPLY_CAPS } from '@agentage/extension/internal';

type Listener = (chunk: Buffer) => void;
type Hook = { over?: () => void };
type Stream = NodeJS.EventEmitter & { destroyed: boolean; destroy: (err?: Error) => void };

// One message (a row) past this is refused at its header: bytea travels as hex, so twice the reply cap.
export const MESSAGE_LIMIT = 2 * REPLY_CAPS.maxBytes + 2 ** 20;
const hooks = new WeakMap<pg.ClientBase, Hook>();

// Reads the 5-byte headers (type, length) of the server's messages across chunks; true past the limit.
export const messageSplitter = (limit: number) => {
  let [need, head] = [0, Buffer.alloc(0)];
  return (chunk: Buffer): boolean => {
    for (let at = 0; at < chunk.length;) {
      const take = need > 0 ? Math.min(need, chunk.length - at) : 5 - head.length;
      if (need > 0) [need, at] = [need - take, at + take];
      else [head, at] = [Buffer.concat([head, chunk.subarray(at, at + take)]), at + take];
      if (need > 0 || head.length < 5) continue;
      need = head.readUInt32BE(1) - 4;
      head = Buffer.alloc(0);
      if (need > limit) return true;
    }
    return false;
  };
};

// Before node-pg's parser, which reads a whole message into memory and can throw in the socket handler.
export const watchWire = (client: pg.ClientBase, limit = MESSAGE_LIMIT): void => {
  const stream = (client as unknown as { connection: { stream: Stream } }).connection.stream;
  const parsers = stream.listeners('data') as Listener[];
  const [over, hook] = [messageSplitter(limit), {} as Hook];
  hooks.set(client, hook);
  stream.removeAllListeners('data');
  stream.on('data', (chunk: Buffer) => {
    if (stream.destroyed) return;
    if (over(chunk)) return void (stream.destroy(), hook.over?.());
    try {
      for (const parse of parsers) parse(chunk);
    } catch (err) {
      stream.destroy(err as Error);
    }
  });
};

// The call that owns the client now: told when a message is past the limit.
export const onOversize = (client: pg.ClientBase, over?: () => void): void => {
  const hook = hooks.get(client);
  if (hook) hook.over = over;
};
