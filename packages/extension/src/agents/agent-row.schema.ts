import { z } from 'zod';
import { AgentFrontMatterSchema, MODEL_TIERS } from './agent-file.schema.js';

const { name, title, description } = AgentFrontMatterSchema.shape;

// What a list shows of one agent: never the prompt. Not strict: a reader drops a key it does not know.
export const AgentRowSchema = z.object({
  id: z.string().describe('`<extension id>/<name>`.'),
  name,
  title,
  description,
  tools: z.array(z.string()).describe('As `tools/list` names them: `<extension id>_<name>`.'),
  model: z.enum(MODEL_TIERS),
  writes: z.boolean().default(false).describe('The agent file has a write scope.'),
  cloud: z.boolean().default(false).describe('The agent may run on a cloud app host.'),
  surface: z.object({ cli: z.boolean(), panel: z.boolean(), tool: z.boolean() }),
  hash: z
    .string()
    .regex(/^sha256:[0-9a-f]{64}$/)
    .describe('The hash of the agent file: an edit changes it.'),
});

export type AgentRow = z.infer<typeof AgentRowSchema>;

export const agentsAreOwn = ({ id, agents }: { id: string; agents?: AgentRow[] }) =>
  (agents ?? []).every((agent) => agent.id === `${id}/${agent.name}`);

export const AGENTS_RULE = { message: 'every agent is {id}/{name}', path: ['agents'] };
