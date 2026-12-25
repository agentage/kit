import { basename, join } from 'node:path';
import { AGENT_FILE_SUFFIX, type AgentFile } from '../../agents/agent-file.js';
import { AGENT_LIMITS_MAX } from '../../agents/agent-file.schema.js';
import { isNamedAsFile, readAgents, type AgentRead } from '../../agents/package-agents.js';
import { readJsonIfExists } from '../../manifest/read-manifest.js';
import { type McpSnapshot } from '../../mcp/snapshot.js';
import { prefixed } from '../../mcp/tools.js';
import { type CheckInput, type Finding } from '../check.js';

// Tool name to read-only; a tool with no hint counts as a write tool, as in the MCP spec.
type Tools = Map<string, boolean>;
type Contract = { id: string; tools: Tools };

const contractOf = async ({ dir, pkg }: CheckInput): Promise<Contract> => {
  const { id } = pkg.agentage;
  const committed = (await readJsonIfExists(join(dir, `${id}.mcpc.json`))) as
    McpSnapshot | undefined;
  const tools = (committed?.tools ?? []).map(({ name, annotations }): [string, boolean] => [
    String(name),
    (annotations as { readOnlyHint?: unknown } | undefined)?.readOnlyHint === true,
  ]);
  return { id, tools: new Map(tools) };
};

const toolProblems = ({ tools, writes }: AgentFile, contract: Contract): string[] => {
  if (!Array.isArray(tools))
    return ['tools: a map of extensions is not supported, list the tools of this extension'];
  return tools.flatMap((name) => {
    const readOnly = contract.tools.get(prefixed(contract.id, name));
    if (readOnly === undefined) return [`tool ${name} is not in ${contract.id}.mcpc.json`];
    if (readOnly || writes !== 'none') return [];
    return [`tool ${name} has no readOnlyHint: true, and a write tool needs the key writes`];
  });
};

const limitProblems = ({ limits }: AgentFile): string[] =>
  (['turns', 'seconds', 'credits'] as const).flatMap((key) =>
    limits[key] > AGENT_LIMITS_MAX[key]
      ? [`limits.${key} ${limits[key]} is over the host limit ${AGENT_LIMITS_MAX[key]}`]
      : []
  );

const nameProblems = (file: string, { name }: AgentFile, all: AgentRead[]): string[] => {
  const others = all.filter((read) => read.file !== file && read.agent?.name === name);
  return [
    ...(isNamedAsFile(file, name)
      ? []
      : [`name ${name} is not the file name ${basename(file, AGENT_FILE_SUFFIX)}`]),
    ...others.map((read) => `name ${name} is also in ${read.file}`),
  ];
};

// Entries of the npm `files` list that take src/agents with them.
const SHIPS_AGENTS =
  /^(?:\.?\/)?(?:\*.*|src(?:\/|\/\*.*)?|src\/agents(?:\/|\/\*.*|\/.+\.agent\.md)?)$/;

const partProblems = ({ pkg }: CheckInput, count: number): string[] => {
  if (!pkg.agentage.parts.agents)
    return count > 0 ? ['src/agents has agent files: set parts.agents to true'] : [];
  if (count === 0) return ['parts.agents is on, but src/agents has no <name>.agent.md file'];
  const { files } = pkg as { files?: unknown };
  const ships = !Array.isArray(files) || files.some((entry) => SHIPS_AGENTS.test(String(entry)));
  return ships ? [] : ['files has no src/agents: the published package would have no agents'];
};

// The key parts.agents, then each agent file against the committed tool list and the host limits.
export const agentFindings = async (input: CheckInput): Promise<Finding[]> => {
  const all = await readAgents(input.dir);
  const part = partProblems(input, all.length).map((problem) => ({
    file: 'package.json',
    problem,
  }));
  if (all.length === 0) return part;
  const contract = await contractOf(input);
  const found = all.flatMap(({ file, agent, error }) => {
    const problems = agent
      ? [
          ...nameProblems(file, agent, all),
          ...toolProblems(agent, contract),
          ...limitProblems(agent),
        ]
      : [error ?? 'cannot be read'];
    return problems.map((problem) => ({ file, problem }));
  });
  return [...part, ...found];
};
