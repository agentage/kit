import { z } from 'zod';
import { type RunStatus } from '@agentage/extension/agents';

const NameSchema = z
  .string()
  .max(32)
  .regex(/^[a-z][a-z0-9-]*$/);

export const ExtensionParamsSchema = z.object({ id: NameSchema });
export const AgentParamsSchema = z.object({ id: NameSchema, name: NameSchema });

export const RUN_TRIGGERS = ['manual', 'cron', 'change', 'api'] as const;
const RUN_STATUSES = [
  'queued',
  'running',
  'waiting',
  'completed',
  'failed',
  'cancelled',
  'expired',
] as const satisfies readonly RunStatus[];

export const StartRunSchema = z.strictObject({
  input: z.record(z.string(), z.unknown()),
  session: z.string().min(1).max(200).nullish(),
  stream: z.boolean().default(false),
  trigger: z.enum(['manual', 'api']).default('manual'),
});

export const StartHeadersSchema = z.object({
  'idempotency-key': z.string().min(1).max(255).optional(),
});

export const RunParamsSchema = AgentParamsSchema.extend({ run: z.string().max(64) });

export const PageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: z.string().min(1).max(200).optional(),
});

// One value or more, with a comma between them.
const listOf = <T extends z.ZodType<unknown, string>>(value: T) =>
  z
    .string()
    .transform((text) => text.split(','))
    .pipe(z.array(value))
    .optional();

export const HostRunsSchema = PageSchema.extend({
  status: listOf(z.enum(RUN_STATUSES)),
  agent: listOf(z.string().regex(/^[a-z][a-z0-9-]*\/[a-z][a-z0-9-]*$/)),
  trigger: listOf(z.enum(RUN_TRIGGERS)),
});

export const EventsHeadersSchema = z.object({
  'last-event-id': z.coerce.number().int().nonnegative().optional(),
});

export const AnswerSchema = z.strictObject({ request: z.string().min(1), value: z.string() });

export type HostRunsQuery = z.infer<typeof HostRunsSchema>;
export type RunRef = z.infer<typeof RunParamsSchema>;
export type AgentRef = z.infer<typeof AgentParamsSchema>;
export type StartRun = z.infer<typeof StartRunSchema>;
