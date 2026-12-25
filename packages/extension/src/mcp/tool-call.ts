import { agcidOf } from '../agcid/agcid.js';
import { currentAgcid } from '../agcid/current.js';
import { runAsCaller } from '../auth/caller-scope.js';
import { wideFieldsOf, type Caller } from '../auth/token-check.js';
import { fail, isFailure, type Failure } from '../envelope/envelope.js';
import { type Log } from '../log/log.js';
import { hinted, type CacheHint } from './connector-info.js';
import { isToolResult, type ToolEntry, type ToolResult } from './tools.js';

const text = (value: string) => [{ type: 'text' as const, text: value }];

// A failed tool: isError, else INTERNAL; with an output schema also the REST error shape and an agcid.
const errorResult = (entry: ToolEntry, err: unknown, log: Log, tool: string) => {
  const failure: Failure = isFailure(err) ? err : fail('INTERNAL', 'Internal error');
  if (failure.status >= 500) log.error(err, tool);
  const content = text(failure.message);
  if (!entry.spec.output) return { isError: true, content };
  const error = { code: failure.code, message: failure.message, agcid: agcidOf(currentAgcid()) };
  return { isError: true, content, structuredContent: { error } };
};

const argsOf = (entry: ToolEntry, args: Record<string, unknown>) => {
  const parsed = entry.spec.input.safeParse(args);
  if (parsed.success) return parsed.data;
  const fields = new Set(parsed.error.issues.map((issue) => issue.path.join('.') || '(root)'));
  throw fail('VALIDATION_ERROR', `Invalid arguments: ${[...fields].join(', ')}`);
};

// The tool's own text; its structured part still meets the output schema.
const ownResultOf = (entry: ToolEntry, { content, isError, structuredContent }: ToolResult) => {
  if (isError) return { isError, content };
  if (!entry.spec.output) return { content };
  const output = entry.spec.output.parse(structuredContent);
  return { content, structuredContent: output as Record<string, unknown> };
};

// No output schema: the answer is text only, as a client of a tool with no outputSchema expects.
const resultOf = (entry: ToolEntry, value: unknown) => {
  if (isToolResult(value)) return ownResultOf(entry, value);
  if (!entry.spec.output) return { content: text(JSON.stringify(value ?? null)) };
  const output = entry.spec.output.parse(value);
  return {
    content: text(JSON.stringify(output)),
    structuredContent: output as Record<string, unknown>,
  };
};

// One tools/call: the arguments checked, the handler run as the caller, one mcp row.
export const callback =
  (
    entry: ToolEntry,
    log: Log,
    tool: string,
    caller: Caller | null,
    authorization?: string,
    hint?: CacheHint
  ) =>
  async (args: Record<string, unknown>) => {
    const start = performance.now();
    const ms = () => Math.round(performance.now() - start);
    try {
      const answer = await runAsCaller(
        caller,
        () => entry.handler(argsOf(entry, args), caller),
        authorization
      );
      const result = resultOf(entry, answer);
      log.mcp({ tool, ms: ms(), ...wideFieldsOf(caller) });
      // A tool error is never kept.
      return 'isError' in result ? result : hinted(result, hint);
    } catch (err) {
      // A 4xx is a rejection, not a failure: the row stays info.
      const error = isFailure(err) && err.status < 500 ? {} : { error: err };
      log.mcp({ tool, ms: ms(), ...error, ...wideFieldsOf(caller) });
      return errorResult(entry, err, log, tool);
    }
  };
