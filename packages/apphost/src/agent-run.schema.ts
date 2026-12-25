import { z } from 'zod';

const NameSchema = z
  .string()
  .max(32)
  .regex(/^[a-z][a-z0-9-]*$/);

export const ExtensionParamsSchema = z.object({ id: NameSchema });
export const AgentParamsSchema = z.object({ id: NameSchema, name: NameSchema });

export const StartRunSchema = z.strictObject({
  input: z.record(z.string(), z.unknown()),
  session: z.string().min(1).max(200).nullish(),
  stream: z.boolean().default(false),
});

export const StartHeadersSchema = z.object({
  'idempotency-key': z.string().min(1).max(255).optional(),
});

export type AgentRef = z.infer<typeof AgentParamsSchema>;
export type StartRun = z.infer<typeof StartRunSchema>;
