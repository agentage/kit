import { basename } from 'node:path';
import { messageOf } from '../log/log.js';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { prefixed } from '../mcp/tools.js';
import { AGENT_FILE_SUFFIX, listAgentFiles, readAgentFile, type AgentFile } from './agent-file.js';
import { type AgentRow } from './agent-row.schema.js';

export interface AgentRead {
  file: string;
  agent?: AgentFile;
  error?: string;
}

const readOne = (dir: string, file: string): Promise<AgentRead> =>
  readAgentFile(dir, file).then(
    (agent) => ({ file, agent }),
    (err: unknown) => ({ file, error: messageOf(err) })
  );

// Every agent file of a package folder, with the reason when one cannot be read.
export const readAgents = async (dir: string): Promise<AgentRead[]> =>
  Promise.all((await listAgentFiles(dir)).map((file) => readOne(dir, file)));

export const isNamedAsFile = (file: string, name: string): boolean =>
  name === basename(file, AGENT_FILE_SUFFIX);

// The agents of a package, linked or installed; read from disk at each call, so an edit needs no restart.
export const agentsOf = async (dir: string, pkg: ExtensionPackage): Promise<AgentFile[]> => {
  if (!pkg.agentage.parts.agents) return [];
  return (await readAgents(dir)).flatMap(({ file, agent }) =>
    agent && isNamedAsFile(file, agent.name) ? [agent] : []
  );
};

// One agent by name, with the reason when its file is there but cannot be used.
export const findAgent = async (
  dir: string,
  pkg: ExtensionPackage,
  name: string
): Promise<AgentRead | undefined> => {
  if (!pkg.agentage.parts.agents) return undefined;
  const read = (await readAgents(dir)).find(({ file }) => isNamedAsFile(file, name));
  if (!read?.agent || read.agent.name === name) return read;
  return { file: read.file, error: `name ${read.agent.name} is not the file name ${name}` };
};

// The tools of an agent as `tools/list` names them: `{id}_{name}`.
export const agentToolNames = (id: string, { tools }: AgentFile): string[] =>
  Object.entries(Array.isArray(tools) ? { [id]: tools } : tools).flatMap(([owner, names]) =>
    names.map((name) => prefixed(owner, name))
  );

export const agentRowOf = (id: string, agent: AgentFile): AgentRow => {
  const { name, title, description, model, cloud, surface, hash } = agent;
  const writes = agent.writes !== 'none';
  const tools = agentToolNames(id, agent);
  const flags = { writes, cloud, surface, hash };
  return { id: `${id}/${name}`, name, title, description, tools, model, ...flags };
};
