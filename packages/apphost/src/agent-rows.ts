import {
  agentRowOf,
  agentsOf,
  readManifest,
  type AgentRow,
  type HostEntry,
} from '@agentage/extension/internal';
import { type Entry } from './supervisor.js';

// From the package folder at each read, not from the child: an edited agent file needs no restart.
export const agentRowsOf = async ({ id, dir, install }: Entry): Promise<AgentRow[]> => {
  if (!dir || install.enabled === false) return [];
  const agents = await readManifest(dir)
    .then((pkg) => agentsOf(dir, pkg))
    .catch(() => []);
  return agents.map((agent) => agentRowOf(id, agent));
};

export const withAgents = (entry: HostEntry, agents: AgentRow[] = []): HostEntry =>
  agents.length > 0 ? { ...entry, agents } : entry;
