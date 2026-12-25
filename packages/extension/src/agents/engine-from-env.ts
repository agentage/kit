import { createFakeEngine, type FakeEngineOptions } from './fake-engine.js';
import { RunnerError } from './runner-error.js';
import { type AgentEngine } from './runner.types.js';

export const AGENT_ENGINE_ENV = 'AGENTAGE_AGENT_ENGINE';
export const AGENT_ENGINES = { fake: 'echo', 'fake-loop': 'loop' } as const;

// Undefined when the variable is not set: the host then takes its own engine.
export const engineFromEnv = (
  env: Record<string, string | undefined>,
  deps: Omit<FakeEngineOptions, 'mode'>
): AgentEngine | undefined => {
  const name = env[AGENT_ENGINE_ENV];
  if (!name) return undefined;
  if (!Object.hasOwn(AGENT_ENGINES, name))
    throw new RunnerError('engine-unknown', `${AGENT_ENGINE_ENV}: no engine ${name}`);
  return createFakeEngine({ ...deps, mode: AGENT_ENGINES[name as keyof typeof AGENT_ENGINES] });
};
