import { AGENT_LIMITS_MAX } from './agent-file.schema.js';
import { agentToolNames } from './package-agents.js';
import { RUN_LIMITS } from './run-event.schema.js';
import { RunnerError } from './runner-error.js';
import { type RunSpec, type ToolBinding } from './runner.types.js';

export const allowedTools = (tools: ToolBinding): string[] =>
  tools.kind === 'mcp' ? tools.allow : tools.tools.map(({ name }) => name);

const checkLimits = ({ limits }: RunSpec): void => {
  for (const key of RUN_LIMITS) {
    // Not `<= 0`: NaN must be refused too, or it would be no limit.
    if (!(limits[key] > 0)) throw new RunnerError('spec-invalid', `limits.${key} is not over 0`);
    if (limits[key] > AGENT_LIMITS_MAX[key])
      throw new RunnerError('limits-over-max', `limits.${key} is over ${AGENT_LIMITS_MAX[key]}`);
  }
};

export const checkSpec = (spec: RunSpec): void => {
  const { agent, tools } = spec;
  if (!spec.workDir || !spec.model.name)
    throw new RunnerError('spec-invalid', 'a run needs workDir and model.name');
  checkLimits(spec);
  if (!Array.isArray(agent.tools))
    throw new RunnerError('tools-map', `${agent.name}: a map of extensions is not supported`);
  if (agent.writes !== 'none')
    throw new RunnerError('writes-refused', `${agent.name}: an agent with writes cannot run`);
  const wanted = agentToolNames(agent.extension.id, agent).toSorted().join();
  if (allowedTools(tools).toSorted().join() !== wanted)
    throw new RunnerError('tools-mismatch', `the allowed tools are not exactly: ${wanted}`);
};
