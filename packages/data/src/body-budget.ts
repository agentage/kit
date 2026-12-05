import { type Request, type RequestHandler, type Response } from 'express';
import { fail, REQUEST_CAPS } from '@agentage/extension/internal';
import { keyOf } from './keys.js';

const [GRACE_MS, STOP_BYTES] = [1000, 64 * 1024];

export type BodyBudget = { reserve: (ext: string, bytes: number) => (() => void) | undefined };

// One extension holds at most half of the budget, so it cannot starve the others.
export const createBodyBudget = (total: number): BodyBudget => {
  const held = new Map<string, number>();
  let all = 0;
  const reserve = (ext: string, bytes: number) => {
    const mine = held.get(ext) ?? 0;
    if (all + bytes > total || mine + bytes > total / 2) return undefined;
    all += bytes;
    held.set(ext, mine + bytes);
    let freed = false;
    return () => {
      if (freed) return;
      freed = true;
      all -= bytes;
      held.set(ext, (held.get(ext) ?? bytes) - bytes);
    };
  };
  return { reserve };
};

// A response sent before the body arrived says Connection: close, so node ends the socket after the flush (no half-read body on a live socket).
// The grace read (64 KiB at most) and the destroy are the backstop for a client that keeps sending.
export const closeUnread: RequestHandler = (req, res, next) => {
  const writeHead = res.writeHead.bind(res) as (...args: unknown[]) => Response;
  res.writeHead = ((...args: unknown[]) => {
    if (!req.complete) res.setHeader('Connection', 'close');
    return writeHead(...args);
  }) as Response['writeHead'];
  res.once('prefinish', () => {
    if (req.complete) return;
    let seen = 0;
    req.on('data', (chunk: Buffer) => (seen += chunk.length) >= STOP_BYTES && req.pause());
    setTimeout(() => req.socket.destroy(), GRACE_MS).unref();
  });
  next();
};

const lengthOf = (req: Request): number | undefined => {
  const text = req.get('content-length');
  return text !== undefined && /^\d{1,12}$/.test(text) ? Number(text) : undefined;
};

const BYTES = 'dataBytes';
// The in-flight slot calls this when it is freed: the bytes stay held while the call is queued.
export const freeBytes = (res: Response): void =>
  (res.locals[BYTES] as (() => void) | undefined)?.();

// The key is known and a slot is taken: reserve the declared bytes before one of them is read.
export const admitBody =
  (budget: BodyBudget, bodyMs: number): RequestHandler =>
  (req, res, next) => {
    const length = lengthOf(req);
    if (length === undefined) {
      res
        .status(411)
        .set('Connection', 'close')
        .json({
          success: false,
          error: { code: 'VALIDATION_ERROR', message: 'Content-Length is required' },
        });
      return;
    }
    if (length > REQUEST_CAPS.maxBytes)
      throw fail('PAYLOAD_TOO_LARGE', `over ${REQUEST_CAPS.maxBytes} bytes`, { code: 'TOO_LARGE' });
    const held = budget.reserve(keyOf(res).ext, length);
    if (!held)
      throw fail('RATE_LIMITED', 'the request bodies in flight are full', { code: 'BUSY' });
    res.locals[BYTES] = held;
    const timer = setTimeout(() => req.complete || req.socket.destroy(), bodyMs).unref();
    res.once('close', () => clearTimeout(timer));
    next();
  };
