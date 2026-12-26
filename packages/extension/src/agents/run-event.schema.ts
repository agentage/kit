import { z } from 'zod';

const count = z.int().nonnegative();
const text = z.string();

// Running totals of a run, never a difference.
export const UsageSchema = z.object({
  turns: count,
  toolCalls: count,
  toolErrors: count,
  tokensIn: count,
  tokensOut: count,
  credits: z.number().nonnegative(),
});

export const RUN_ID = /^run_[0-9a-f]{12}$/;
export const MODEL_PROVIDERS = ['copilot', 'own-key', 'local', 'host', 'fake'] as const;
export const RUN_ERRORS = ['model', 'tool', 'limit', 'engine', 'internal'] as const;
export const RUN_LIMITS = ['turns', 'seconds', 'credits'] as const;

const event = <T extends string, S extends z.ZodRawShape>(type: T, shape: S) =>
  z.object({ type: z.literal(type), seq: z.int().positive(), at: z.iso.datetime(), ...shape });

const engineEvents = [
  event('message.delta', { text }),
  event('message', { text }),
  event('tool.started', { call: text, tool: text, args: z.unknown() }),
  event('tool.completed', { call: text, ok: z.boolean(), ms: z.number().nonnegative() }),
  event('input.required', { request: text, kind: z.enum(['review', 'question']) }),
  event('usage', UsageSchema.shape),
] as const;

const usage = UsageSchema;
const finalEvents = [
  event('run.completed', { output: z.unknown(), usage }),
  event('run.failed', { error: z.enum(RUN_ERRORS), message: text, usage }),
  event('run.cancelled', { reason: text.optional(), usage }),
  event('run.expired', { limit: z.enum(RUN_LIMITS), usage }),
] as const;

const started = event('run.started', {
  run: z.string().regex(RUN_ID),
  agent: text,
  version: text,
  hash: text,
  where: z.enum(['local', 'cloud']),
  model: z.object({ provider: z.enum(MODEL_PROVIDERS), name: text }),
});

export const RunEventSchema = z.discriminatedUnion('type', [
  started,
  ...engineEvents,
  ...finalEvents,
]);

type Unstamped<E> = E extends unknown ? Omit<E, 'seq' | 'at'> : never;

export type Usage = z.infer<typeof UsageSchema>;
export type RunEvent = z.infer<typeof RunEventSchema>;
export type RunStarted = z.infer<typeof started>;
export type FinalEvent = z.infer<(typeof finalEvents)[number]>;
export type FinalBody = Unstamped<FinalEvent>;
export type RunEventBody = Unstamped<RunEvent>;
// What an engine may emit; the runner alone writes the start, the end, seq and at.
export type EngineEvent = Unstamped<z.infer<(typeof engineEvents)[number]>>;

export const isEngineEvent = (body: { type: string }): boolean =>
  engineEvents.some(({ shape }) => shape.type.value === body.type);

export const isFinalEvent = (entry: RunEvent): entry is FinalEvent =>
  finalEvents.some(({ shape }) => shape.type.value === entry.type);
