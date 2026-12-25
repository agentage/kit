import { basename, join } from 'node:path';
import {
  AGENT_FILE_SUFFIX,
  listAgentFiles,
  readAgentFile,
  type AgentFile,
} from '../../agents/agent-file.js';
import { AGENT_LIMITS_MAX } from '../../agents/agent-file.schema.js';
import { messageOf } from '../../log/log.js';
import { readJsonIfExists } from '../../manifest/read-manifest.js';
import { type McpSnapshot } from '../../mcp/snapshot.js';
import { prefixed } from '../../mcp/tools.js';
import { type CheckInput, type Finding } from '../check.js';

// Tool name to read-only; a tool with no hint counts as a write tool, as in the MCP spec.
type Tools = Map<string, boolean>;
type Contract = { id: string; tools: Tools };
type Read = { file: string; agent?: AgentFile; error?: string };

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

const nameProblems = (file: string, { name }: AgentFile, all: Read[]): string[] => {
  const expected = basename(file, AGENT_FILE_SUFFIX);
  const others = all.filter((read) => read.file !== file && read.agent?.name === name);
  return [
    ...(name === expected ? [] : [`name ${name} is not the file name ${expected}`]),
    ...others.map((read) => `name ${name} is also in ${read.file}`),
  ];
};

const read = async (dir: string, file: string): Promise<Read> =>
  readAgentFile(dir, file).then(
    (agent) => ({ file, agent }),
    (err: unknown) => ({ file, error: messageOf(err) })
  );

// Each src/agents/<name>.agent.md against the committed tool list and the host limits.
export const agentFindings = async (input: CheckInput): Promise<Finding[]> => {
  const files = await listAgentFiles(input.dir);
  if (files.length === 0) return [];
  const contract = await contractOf(input);
  const all = await Promise.all(files.map((file) => read(input.dir, file)));
  return all.flatMap(({ file, agent, error }) => {
    const problems = agent
      ? [
          ...nameProblems(file, agent, all),
          ...toolProblems(agent, contract),
          ...limitProblems(agent),
        ]
      : [error ?? 'cannot be read'];
    return problems.map((problem) => ({ file, problem }));
  });
};
