import { type AgentDefinition } from '@agentage/extension/agents';
import { fail, findAgent, readManifest } from '@agentage/extension/internal';
import { refuse } from './agent-refusal.js';
import { type AgentRef } from './agent-run.schema.js';
import { type Entries } from './entries.js';
import { type Entry } from './supervisor.js';

export const agentEntryOf = (entries: Entries, id: string): Entry => {
  const entry = entries.get(id);
  if (!entry) throw refuse('AGENT_NOT_FOUND', `${id} is not installed`);
  if (entry.install.enabled === false) throw refuse('AGENT_NOT_FOUND', `${id} is disabled`);
  return entry;
};

// A linked row has its folder before its first start; one installed by version only after it.
const dirOf = ({ id, state, dir, install }: Entry): string => {
  const at = dir ?? install.source;
  if (!at) throw fail('UNAVAILABLE', `${id} is ${state}: try again`, { retryAfter: 5 });
  return at;
};

// The file of an agent, also one that cannot be used.
export const findAgentFile = async (entries: Entries, { id, name }: AgentRef) => {
  const dir = dirOf(agentEntryOf(entries, id));
  const pkg = await readManifest(dir).catch(() => {
    throw refuse('AGENT_REFUSED', `the manifest of ${id} cannot be read`);
  });
  const found = await findAgent(dir, pkg, name);
  if (!found) throw refuse('AGENT_NOT_FOUND', `${id} has no agent ${name}`);
  return { found, version: pkg.version };
};

// Read from the file at each run start: an edited prompt needs no restart.
export const readAgent = async (entries: Entries, ref: AgentRef): Promise<AgentDefinition> => {
  const { found, version } = await findAgentFile(entries, ref);
  if (!found.agent) throw refuse('AGENT_REFUSED', `${found.file}: ${found.error}`);
  return { ...found.agent, extension: { id: ref.id, version } };
};
