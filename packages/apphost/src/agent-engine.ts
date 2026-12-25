import {
  type AgentDefinition,
  type AgentEngine,
  engineFromEnv,
  RunnerError,
  type RunSpec,
} from '@agentage/extension/agents';
import { type Log } from '@agentage/extension/internal';
import { type AgentTools } from './agent-tools.js';
import { createCopilotEngine } from './agent/copilot-engine.js';
import { COPILOT_MODELS, type Env } from './agent/copilot-options.js';
import { loadSdk, type LoadSdk } from './agent/copilot-sdk.js';
import { type EngineSetting, engineSettingOf } from './agent/engine-setting.js';

export interface HostEngine {
  engine: AgentEngine;
  provider: EngineSetting['provider'];
  modelOf(agent: AgentDefinition): RunSpec['model'];
  // Why no run can start now; undefined when one can.
  problem(): Promise<string | undefined>;
}

export interface HostEngineDeps {
  env: Env;
  tools: AgentTools;
  log: Log;
  load: LoadSdk;
}

const NO_ENGINE: AgentEngine = { start: () => Promise.reject(new Error('no agent engine')) };

// The fake engine maps its input in one tick, so the tool schemas are read before it starts.
const fakeEngine = (env: Env, tools: AgentTools): AgentEngine => {
  const engine = engineFromEnv(env, { callTool: tools.call, argsOf: tools.argsOf }) ?? NO_ENGINE;
  const start: AgentEngine['start'] = async (spec, emit) => {
    await tools.learn(spec.agent.extension.id);
    return engine.start(spec, emit);
  };
  return { start };
};

// Asked at each start, so an SDK installed later needs no restart of the daemon.
const sdkProblem = async (load: LoadSdk): Promise<string | undefined> => {
  try {
    await loadSdk(load);
    return undefined;
  } catch (err) {
    if (err instanceof RunnerError) return err.message;
    return `the Copilot SDK does not load: ${(err as Error).message}`;
  }
};

const engineOf = (
  { env, tools, log, load }: HostEngineDeps,
  { provider, problem }: EngineSetting
) => {
  if (problem !== undefined) return { engine: NO_ENGINE, problem: async () => problem };
  if (provider === 'fake')
    return { engine: fakeEngine(env, tools), problem: async () => undefined };
  return { engine: createCopilotEngine({ env, load, log }), problem: () => sdkProblem(load) };
};

// A bad setting costs the runs, never the daemon.
export const hostEngine = (deps: HostEngineDeps): HostEngine => {
  const setting = engineSettingOf(deps.env);
  const { provider, model, problem } = setting;
  if (problem !== undefined) deps.log.warn('no agent engine', { reason: problem });
  const modelOf = ({ model: tier }: AgentDefinition): RunSpec['model'] =>
    model ?? { provider, name: COPILOT_MODELS[tier] ?? tier };
  return { ...engineOf(deps, setting), provider, modelOf };
};
