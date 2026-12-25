import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { formatIssues } from '../manifest/read-manifest.js';
import { AgentFrontMatterSchema, type AgentFrontMatter } from './agent-file.schema.js';
import { readFrontMatter } from './front-matter.js';

export const AGENTS_DIR = 'src/agents';
export const AGENT_FILE_SUFFIX = '.agent.md';

export interface AgentFile extends AgentFrontMatter {
  // The body: the system prompt.
  prompt: string;
  // sha256 of the whole file, so an edit of a comment counts too.
  hash: string;
}

export const agentFileHash = (text: string): string =>
  `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`;

export const parseAgentFile = (text: string): AgentFile => {
  const { data, body } = readFrontMatter(text);
  const result = AgentFrontMatterSchema.safeParse(data);
  if (!result.success)
    throw new Error(`front matter: ${formatIssues(result.error.issues).replace(/^: /, '')}`);
  if (!body) throw new Error('has no prompt: write it below the front matter');
  return { ...result.data, prompt: body, hash: agentFileHash(text) };
};

export const readAgentFile = async (dir: string, file: string): Promise<AgentFile> =>
  parseAgentFile(await readFile(join(dir, file), 'utf8'));

// The agent files of a package, sorted, as paths from its folder; none when there is no folder.
export const listAgentFiles = async (dir: string): Promise<string[]> => {
  const names = await readdir(join(dir, AGENTS_DIR)).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return [];
    throw err;
  });
  const files = names.filter((name) => name.endsWith(AGENT_FILE_SUFFIX)).sort();
  return files.map((name) => `${AGENTS_DIR}/${name}`);
};
