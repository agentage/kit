import express, { type ErrorRequestHandler, type RequestHandler, type Response } from 'express';
import { z } from 'zod';
import { type DbCall, fail, REQUEST_CAPS } from '@agentage/extension/internal';
import { decodeValue } from './encoding.js';
import { freeBytes } from './body-budget.js';
import { keyOf } from './keys.js';

const caps = REQUEST_CAPS;

// The daemon's value length; the kernel cap of each process bounds the memory of one call.
export const SERVICE_LIMITS = { length: 16 * 1024 * 1024 };
const tooLarge = (message: string) => fail('PAYLOAD_TOO_LARGE', message, { code: 'TOO_LARGE' });

// A value over the SQLite length limit is refused here, before it reaches a worker.
const valueOf = (raw: unknown) => {
  const value = decodeValue(raw);
  if (typeof value === 'string' || value instanceof Uint8Array) {
    const size = typeof value === 'string' ? Buffer.byteLength(value) : value.byteLength;
    if (size > SERVICE_LIMITS.length) throw tooLarge(`a value over ${SERVICE_LIMITS.length} bytes`);
  }
  return value;
};

const ParamsSchema = z
  .union([z.array(z.unknown()), z.record(z.string(), z.unknown())])
  .transform((p) => {
    if (Object.keys(p).length > caps.maxParams) throw tooLarge(`over ${caps.maxParams} params`);
    return Array.isArray(p)
      ? p.map(valueOf)
      : Object.fromEntries(Object.entries(p).map(([k, v]) => [k, valueOf(v)]));
  });
const StepSchema = z.strictObject({ sql: z.string(), params: ParamsSchema.optional() });

// The body of POST /v1/db/:name/sql: the broker shape with no type, id or name (spec 3.2).
export const SqlBodySchema = z.strictObject({
  op: z.enum(['all', 'get', 'run', 'batch']),
  sql: z.string().optional(),
  params: ParamsSchema.optional(),
  steps: z.array(z.unknown()).optional(),
});

// A checked call with its values decoded; a cap is TOO_LARGE, any other problem a 400.
export const sqlCallOf = (body: unknown): DbCall => {
  const read = SqlBodySchema.safeParse(body);
  if (!read.success) throw fail('VALIDATION_ERROR', 'Not a SQL call');
  const { steps, ...call } = read.data;
  if (steps && steps.length > caps.maxSteps) throw tooLarge(`over ${caps.maxSteps} steps`);
  const parsed = steps?.map((s) => {
    const step = StepSchema.safeParse(s);
    if (!step.success) throw fail('VALIDATION_ERROR', 'Not a SQL step');
    return step.data;
  });
  return { ...call, ...(parsed && { steps: parsed }) };
};

// 8 MiB of JSON at most; a bigger body is TOO_LARGE before it is read.
const tooBig: ErrorRequestHandler = (err: { type?: string }, _req, _res, next) =>
  next(err.type === 'entity.too.large' ? tooLarge(`over ${caps.maxBytes} bytes`) : err);
export const jsonBody: (RequestHandler | ErrorRequestHandler)[] = [
  express.json({ limit: caps.maxBytes }),
  tooBig,
];

const SLOT = 'dataSlot';
type Hold = <T>(work: () => Promise<T>) => Promise<T>;

// The slot stays taken until the work settles, even when the client left; the timer stops a leak.
const slotOf = (release: () => void, res: Response, safetyMs: number): Hold => {
  let held = false;
  res.once('close', () => held || release());
  return (work) => {
    if (res.closed) throw fail('UNAVAILABLE', 'the caller left before the call ran');
    held = true;
    const safety = setTimeout(release, safetyMs).unref();
    return work().finally(() => (clearTimeout(safety), release()));
  };
};

// Runs the work of a call in its in-flight slot.
export const holdSlot = <T>(res: Response, work: () => Promise<T>): Promise<T> =>
  (res.locals[SLOT] as Hold)(work);

// 32 calls in flight for each service key; the next one is BUSY at once (spec 3.5).
export const inFlight = (max = caps.maxInFlight, safetyMs = 120_000): RequestHandler => {
  const open = new Map<string, number>();
  return (_req, res, next) => {
    const { service } = keyOf(res);
    const now = open.get(service) ?? 0;
    if (now >= max) throw fail('RATE_LIMITED', `${max} calls in flight`, { code: 'BUSY' });
    open.set(service, now + 1);
    let freed = false;
    const release = () => {
      if (!freed) open.set(service, (open.get(service) ?? 1) - 1);
      freed = true;
      freeBytes(res);
    };
    res.locals[SLOT] = slotOf(release, res, safetyMs);
    next();
  };
};
