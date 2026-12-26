import { z } from 'zod';
import { refuse } from '../agents/agent-refusal.js';
import { type BoundTool } from '../agents/runner.types.js';
import { type TokenCheck } from '../auth/token-check.js';
import { type Log } from '../log/log.js';
import { callback } from './tool-call.js';
import { prefixed, type ToolEntry } from './tools.js';

interface OwnTools {
  id: string;
  tools: readonly ToolEntry[];
  log: Log;
  tokenCheck: TokenCheck;
}

interface ToolAnswer {
  content: { text: string }[];
  structuredContent?: unknown;
  isError?: boolean | undefined;
}

// What a run gets of a tools/call: the text, else the structured part; a tool error is thrown.
export const answerOf = ({ content, structuredContent, isError }: ToolAnswer): unknown => {
  const text = content.map((part) => part.text).join('\n');
  if (isError) throw new Error(text || 'the tool failed');
  return text || (structuredContent ?? '');
};

// Tools of this process for a run; each call has the checks and the log row of a tools/call.
export const boundTools = (own: OwnTools, names: string[], authorization: string): BoundTool[] =>
  names.map((name) => {
    const entry = own.tools.find((tool) => prefixed(own.id, tool.name) === name);
    if (!entry) throw refuse('AGENT_REFUSED', `this service has no tool ${name}`);
    const { description, input, scope = 'read' } = entry.spec;
    const call = async (args: unknown) => {
      const caller = await own.tokenCheck(authorization, scope);
      const run = callback(entry, own.log, name, caller, authorization);
      return answerOf(await run(args as Record<string, unknown>));
    };
    return { name, description, inputSchema: z.toJSONSchema(input, { io: 'input' }), call };
  });
