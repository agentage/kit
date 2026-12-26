import { z } from 'zod';
import { currentAgcid } from '../agcid/current.js';
import { fail } from '../envelope/envelope.js';
import { messageOf } from '../log/log.js';
import { answerOf } from '../mcp/bound-tools.js';
import { PART_CLIENT_LIMITS } from '../mcp-client/client-limits.js';
import { type PartFailureKind } from '../mcp-client/part-answer.js';
import {
  createPartClient,
  type PartClient,
  type PartClientOptions,
  type PartFailure,
  type PartTarget,
} from '../mcp-client/part-client.js';
import { refuse } from './agent-refusal.js';
import { type BoundTool, type ToolBinding } from './runner.types.js';

export interface RemoteToolsInput {
  // The MCP endpoint of the extension; partTargetAt makes it from an origin.
  target: PartTarget;
  // Of the request that started the run, without the word Bearer.
  token: string;
  // The names of agentToolNames: no other tool is given to the engine.
  allow: readonly string[];
  // Aborts when the run ends: a BoundTool gets no signal from its engine.
  signal: AbortSignal;
  limits?: PartClientOptions['limits'];
}

// A start waits for the list, so it is shorter than the list of a client.
const START_LIMITS = { ...PART_CLIENT_LIMITS, listMs: 5_000 };

const ListedSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  inputSchema: z.record(z.string(), z.unknown()).optional(),
});
type Listed = z.infer<typeof ListedSchema>;

const ResultSchema = z.object({
  content: z.array(z.looseObject({ text: z.string().optional() })).default([]),
  structuredContent: z.unknown().optional(),
  isError: z.boolean().optional(),
});

const WORDS: Record<PartFailureKind, string> = {
  // The words of the token check of a tool in this process.
  refused: 'Invalid token',
  timeout: 'no answer in time, the call can still take effect',
  too_large: 'the answer is too large',
  bad_answer: 'the service gave no valid answer',
  unreachable: 'the service cannot be reached',
  aborted: 'the run has ended',
};

const wordsOf = (failure: PartFailure): string => {
  if (failure.kind === 'rpc_error') return failure.error.message;
  return failure.scope ? `Needs ${failure.scope}` : WORDS[failure.kind];
};

// The text of a service can quote the request.
const withoutToken = (text: string, token: string): string =>
  token ? text.replaceAll(token, '***') : text;

const startFailure = (failure: PartFailure, { target, token }: RemoteToolsInput) => {
  const words = withoutToken(wordsOf(failure), token);
  if (failure.kind === 'refused') return fail(failure.scope ? 'FORBIDDEN' : 'UNAUTHORIZED', words);
  return fail('UNAVAILABLE', `the tools of ${target.id} cannot be listed: ${words}`, {
    retryAfter: 5,
  });
};

const listedBy = async (client: PartClient, input: RemoteToolsInput) => {
  const answer = await client.listTools(input.target, input.token, input.signal);
  if (!answer.ok) throw startFailure(answer, input);
  const tools = answer.value.flatMap((tool) => ListedSchema.safeParse(tool).data ?? []);
  return new Map(tools.map((tool) => [tool.name, tool]));
};

const callOf = (client: PartClient, { name }: Listed, input: RemoteToolsInput) => {
  const { target, token, signal } = input;
  const answer = async (args: unknown) => {
    const got = await client.callTool(target, token, name, args as Record<string, unknown>, signal);
    if (!got.ok) throw new Error(wordsOf(got));
    const result = ResultSchema.safeParse(got.value);
    if (!result.success) throw new Error(WORDS.bad_answer);
    const content = result.data.content.flatMap(({ text }) => (text === undefined ? [] : { text }));
    return answerOf({ ...result.data, content });
  };
  return (args: unknown) =>
    answer(args).catch((err: unknown) => {
      throw new Error(withoutToken(messageOf(err), token));
    });
};

// The tools of an extension that another process serves, for an engine that takes handlers.
export const remoteToolHandlers = async (
  input: RemoteToolsInput
): Promise<Extract<ToolBinding, { kind: 'handlers' }>> => {
  const { target, allow, limits = START_LIMITS } = input;
  const client = createPartClient({ agcid: currentAgcid(), limits });
  const listed = await listedBy(client, input);
  const tools = allow.map((name): BoundTool => {
    const tool = listed.get(name);
    if (!tool) throw refuse('AGENT_REFUSED', `${target.id} lists no tool ${name} for this caller`);
    return { ...tool, call: callOf(client, tool, input) };
  });
  return { kind: 'handlers', tools };
};
