import { z } from 'zod';
import { type SharedErrorCode } from '../shared/shared-error.js';
import { type SqlParams, type SqlStep } from '../shared/shared.types.js';

// The IPC message kind between a sealed child and its daemon, both ways.
export const DB_MESSAGE = 'agentage:db';

export const DB_OPS = ['all', 'get', 'run', 'batch'] as const;

export type DbOp = (typeof DB_OPS)[number];

// What the child sends: the database by the name ctx.db() took; never a mode or a path.
export interface DbRequest {
  type: typeof DB_MESSAGE;
  id: number;
  name: string;
  op: DbOp;
  sql?: string;
  params?: SqlParams;
  steps?: SqlStep[];
}

export type DbOutcome =
  { ok: true; value: unknown } | { ok: false; code: SharedErrorCode; message: string };

export type DbReply = { type: typeof DB_MESSAGE; id: number } & DbOutcome;

const SqlValueSchema = z.union([
  z.null(),
  z.number(),
  z.bigint(),
  z.string(),
  z.instanceof(Uint8Array),
]);

const ParamsSchema = z.union([z.array(SqlValueSchema), z.record(z.string(), SqlValueSchema)]);

// The steps of one batch call; REQUEST_CAPS.maxSteps is this number.
export const MAX_BATCH_STEPS = 10_000;

export const DbRequestSchema = z.strictObject({
  type: z.literal(DB_MESSAGE),
  id: z.number().int().nonnegative(),
  name: z.string().max(80),
  op: z.enum(DB_OPS),
  sql: z.string().optional(),
  params: ParamsSchema.optional(),
  steps: z
    .array(z.strictObject({ sql: z.string(), params: ParamsSchema.optional() }))
    .max(MAX_BATCH_STEPS)
    .optional(),
});

const ReplySchema = z.object({
  type: z.literal(DB_MESSAGE),
  id: z.number(),
  ok: z.boolean(),
});

// A reply of the daemon, or undefined for any other message on the channel (the ready line).
export const replyOf = (msg: unknown): DbReply | undefined =>
  ReplySchema.safeParse(msg).success ? (msg as DbReply) : undefined;
