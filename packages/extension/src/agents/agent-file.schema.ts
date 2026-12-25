import { z } from 'zod';
import { CommandNameSchema } from '../manifest/primitives.schema.js';

export const MODEL_TIERS = ['fast', 'balanced', 'strong'] as const;

// The most a file may ask for on any host; a host may set less.
export const AGENT_LIMITS_MAX = { turns: 50, seconds: 600, credits: 100 } as const;

const ToolNamesSchema = z
  .array(z.string().regex(/^[a-z][a-z0-9_-]*$/))
  .refine((names) => new Set(names).size === names.length, 'names a tool twice');

const LimitsSchema = z.strictObject({
  turns: z.int().positive().default(12),
  seconds: z.int().positive().default(120),
  credits: z.number().positive().default(20),
});

const WritesSchema = z.strictObject({
  folders: z.array(z.string().min(1)).min(1),
  max: z.int().positive(),
  deletes: z.int().nonnegative().default(0),
});

const SurfaceSchema = z.strictObject({
  cli: z.boolean().default(true),
  panel: z.boolean().default(false),
  tool: z.boolean().default(false),
});

export const AgentFrontMatterSchema = z.strictObject({
  name: CommandNameSchema,
  title: z.string().min(1).max(80),
  description: z.string().min(1).max(500),
  // A map names the tools of other extensions by id.
  tools: z.union([ToolNamesSchema, z.record(z.string(), ToolNamesSchema)], {
    error: 'a list of tool names, such as [search, read]',
  }),
  model: z.enum(MODEL_TIERS).default('balanced'),
  limits: LimitsSchema.prefault({}),
  cite: z.boolean().default(false),
  // May run on a cloud app host; false: only on the machine of the user.
  cloud: z.boolean().default(false),
  surface: SurfaceSchema.prefault({}),
  writes: z
    .union([z.literal('none'), WritesSchema], {
      error: 'none, or { folders: [inbox/], max: 20, deletes: 0 }',
    })
    .default('none'),
  input: z.record(z.string(), z.unknown()).optional(),
  output: z.record(z.string(), z.unknown()).optional(),
});

export type AgentFrontMatter = z.infer<typeof AgentFrontMatterSchema>;
