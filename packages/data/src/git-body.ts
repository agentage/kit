import { type Readable, Transform } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { type Request } from 'express';
import { fail } from '@agentage/extension/internal';

export const tooLarge = (message: string) =>
  fail('PAYLOAD_TOO_LARGE', message, { code: 'TOO_LARGE' });

// At most maxBytes after gzip (a client gzips a long fetch); chunked bodies stream, nothing is held.
export const bodyOf = (req: Request, maxBytes: number): Readable => {
  const encoding = req.get('content-encoding');
  if (encoding !== undefined && encoding !== 'gzip')
    throw fail('VALIDATION_ERROR', 'only a gzip or plain body');
  let seen = 0;
  const cap = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      seen += chunk.length;
      done(seen > maxBytes ? tooLarge(`a git body over ${maxBytes} bytes`) : null, chunk);
    },
  });
  const source = encoding === 'gzip' ? req.pipe(createGunzip()) : req;
  source.on('error', (err) => cap.destroy(err));
  req.on('error', (err) => cap.destroy(err));
  return source.pipe(cap);
};

export type Command = { old: string; next: string; ref: string };
const ZERO = '0'.repeat(40);
const FLUSH = Buffer.from('0000');
const COMMAND = /^([0-9a-f]{40}) ([0-9a-f]{40}) (refs\/[^\0\n]+)(?:\0[^\n]*)?\n?$/;
// The refs memory needs (spec 3.4): branches and conflicts, plain names. ops split-git checks the old refs with it.
export const REF =
  /^refs\/(heads|conflicts)\/[A-Za-z0-9][A-Za-z0-9._-]*(\/[A-Za-z0-9][A-Za-z0-9._-]*)*$/;
// A ref of a push is a plain name of at most 200 characters; 1000 updates fit one push.
export const [MAX_REF, MAX_COMMANDS] = [200, 1000];

const commandOf = (line: string): Command => {
  const [, old = '', next = '', ref = ''] = COMMAND.exec(line) ?? [];
  if (!ref || ref.length > MAX_REF || !REF.test(ref) || /\.\.|\.lock$|\.$/.test(ref))
    throw fail('FORBIDDEN', 'a ref outside refs/heads/ and refs/conflicts/, or not a plain name');
  return { old, next, ref };
};

// The pkt-line commands up to the first flush, or undefined while the head is not complete.
export const commandsOf = (head: Buffer): Command[] | undefined => {
  const commands: Command[] = [];
  for (let at = 0; at + 4 <= head.length;) {
    const size = Number.parseInt(head.subarray(at, at + 4).toString('latin1'), 16);
    if (
      !/^[0-9a-f]{4}$/.test(head.subarray(at, at + 4).toString('latin1')) ||
      (size > 0 && size < 5)
    )
      throw fail('VALIDATION_ERROR', 'not a receive-pack request');
    if (size === 0) return commands;
    if (at + size > head.length) return undefined;
    commands.push(commandOf(head.subarray(at + 4, at + size).toString('latin1')));
    if (commands.length > MAX_COMMANDS) throw tooLarge(`over ${MAX_COMMANDS} ref updates`);
    at += size;
  }
  return undefined;
};

export const createsOf = (commands: Command[]) => commands.filter((c) => c.old === ZERO).length;

// Reads the head of a push (at most maxHead bytes); the rest stays in the paused body.
export const readHead = (body: Readable, maxHead: number) =>
  new Promise<{ head: Buffer; commands: Command[] }>((done, refuse) => {
    let head = Buffer.alloc(0);
    const stop = (err?: unknown) => (body.off('data', more), err ? refuse(err) : undefined);
    const more = (chunk: Buffer) => {
      head = Buffer.concat([head, chunk]);
      try {
        const commands = commandsOf(head);
        // A bare flush is the probe a client sends before a long chunked push.
        if (commands?.length || head.equals(FLUSH))
          return (body.pause(), stop(), done({ head, commands: commands ?? [] }));
        if (commands || head.length > maxHead) stop(tooLarge('no ref update in the push head'));
      } catch (err) {
        stop(err);
      }
    };
    body.on('data', more);
    body.once('error', stop);
    const early = () => stop(fail('VALIDATION_ERROR', 'the push ended early'));
    body.once('end', early).once('close', early);
  });
