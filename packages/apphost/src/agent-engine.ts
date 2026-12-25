import { type AgentEngine, engineFromEnv, type RunSpec } from '@agentage/extension/agents';
import { type Log } from '@agentage/extension/internal';
import { type AgentTools } from './agent-tools.js';
import { type Env } from './agent/copilot-options.js';
import { engineSettingOf } from './agent/engine-setting.js';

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

// Undefined: this daemon has no engine; a wrong setting costs the runs, never the daemon.
export const hostEngine = (env: Env, tools: AgentTools, log: Log): HostEngine | undefined => {
  const { model, problem } = engineSettingOf(env);
  if (problem !== undefined) log.warn('no agent engine', { reason: problem });
  // Only the test engines run in the daemon so far.
  if (problem !== undefined || model?.provider !== 'fake') return undefined;
  const engine = engineFromEnv(env, { callTool: tools.call, argsOf: tools.argsOf });
  return engine && { engine: learned(engine, tools), model };
};
