import { z } from 'zod';
import { type RunSpec } from '@agentage/extension/agents';
import { type Env, isLoopback } from './copilot-options.js';

type Provider = Exclude<RunSpec['model']['provider'], 'host'>;

export interface EngineSetting {
  provider: Provider;
  // Not set for copilot: there each agent names its tier.
  model?: RunSpec['model'];
  // Why no run can start; it names the variable, never its value.
  problem?: string;
}

const isWeb = (url: string): boolean =>
  URL.canParse(url) && /^https?:$/.test(new URL(url).protocol);

const key = z.string('AGENTAGE_AGENT_API_KEY is not set');
const model = z.string('AGENTAGE_AGENT_MODEL is not set');
const baseUrl = z
  .string('AGENTAGE_AGENT_BASE_URL is not set')
  .refine(isWeb, { error: 'AGENTAGE_AGENT_BASE_URL is not an http or https URL', abort: true });
const loopbackUrl = baseUrl.refine(isLoopback, {
  error: 'AGENTAGE_AGENT_BASE_URL is not on 127.0.0.1 or localhost',
});

const SettingSchema = z.discriminatedUnion(
  'AGENTAGE_AGENT_ENGINE',
  [
    z.object({ AGENTAGE_AGENT_ENGINE: z.literal('copilot') }),
    z.object({ AGENTAGE_AGENT_ENGINE: z.enum(['fake', 'fake-loop']) }),
    z.object({
      AGENTAGE_AGENT_ENGINE: z.literal('own-key'),
      AGENTAGE_AGENT_BASE_URL: baseUrl,
      AGENTAGE_AGENT_API_KEY: key,
      AGENTAGE_AGENT_MODEL: model,
    }),
    z.object({
      AGENTAGE_AGENT_ENGINE: z.literal('local'),
      AGENTAGE_AGENT_BASE_URL: loopbackUrl,
      AGENTAGE_AGENT_MODEL: model,
    }),
  ],
  'AGENTAGE_AGENT_ENGINE is not copilot, own-key, local, fake or fake-loop'
);

const PROVIDERS = new Map<string, Provider>([
  ['fake', 'fake'],
  ['fake-loop', 'fake'],
  ['own-key', 'own-key'],
  ['local', 'local'],
]);

const modelOf = (set: z.infer<typeof SettingSchema>): RunSpec['model'] | undefined => {
  if (set.AGENTAGE_AGENT_ENGINE === 'copilot') return undefined;
  if (!('AGENTAGE_AGENT_MODEL' in set))
    return { provider: 'fake', name: set.AGENTAGE_AGENT_ENGINE };
  return {
    provider: set.AGENTAGE_AGENT_ENGINE,
    name: set.AGENTAGE_AGENT_MODEL,
    baseUrl: set.AGENTAGE_AGENT_BASE_URL,
    ...('AGENTAGE_AGENT_API_KEY' in set && { apiKey: set.AGENTAGE_AGENT_API_KEY }),
  };
};

// An empty variable is not set; an unknown engine name reports the default provider and its problem.
export const engineSettingOf = (env: Env): EngineSetting => {
  const given = Object.fromEntries(Object.entries(env).filter(([, value]) => value));
  const asked = { AGENTAGE_AGENT_ENGINE: 'copilot', ...given };
  const provider = PROVIDERS.get(asked.AGENTAGE_AGENT_ENGINE) ?? 'copilot';
  const { data, error } = SettingSchema.safeParse(asked);
  if (error) return { provider, problem: error.issues.map(({ message }) => message).join('; ') };
  return { provider, model: modelOf(data) };
};
