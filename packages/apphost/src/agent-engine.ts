import {
  AGENT_ENGINE_ENV,
  type AgentEngine,
  engineFromEnv,
  type RunSpec,
} from '@agentage/extension/agents';
import { type Log } from '@agentage/extension/internal';
import { type AgentTools } from './agent-tools.js';

export interface HostEngine {
  engine: AgentEngine;
  model: RunSpec['model'];
}

// The fake engine maps its input in one tick, so the tool schemas are read before it starts.
const learned = (engine: AgentEngine, tools: AgentTools): AgentEngine => ({
  start: async (spec, emit) => {
    await tools.learn(spec.agent.extension.id);
    return engine.start(spec, emit);
  },
});

// Undefined: this daemon has no engine; a wrong name costs the runs, never the daemon.
export const hostEngine = (
  env: Record<string, string | undefined>,
  tools: AgentTools,
  log: Log
): HostEngine | undefined => {
  try {
    const engine = engineFromEnv(env, { callTool: tools.call, argsOf: tools.argsOf });
    const name = env[AGENT_ENGINE_ENV] ?? '';
    return engine && { engine: learned(engine, tools), model: { provider: 'fake', name } };
  } catch (err) {
    log.warn('no agent engine', { reason: (err as Error).message });
    return undefined;
  }
};
