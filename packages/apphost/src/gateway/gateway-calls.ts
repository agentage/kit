import { type GatewayHandlerOptions, type Log } from '@agentage/extension/internal';
import { type GatewayCaller } from './caller.js';
import { GATEWAY_LIMITS } from './limits.js';
import { type MergedTools, mergeTools } from './merge-tools.js';
import { type PartFailureKind } from './part-answer.js';
import { type PartClient, type PartFailure, type PartTarget } from './part-client.js';
import { type SourceLists } from './source-lists.js';
import { isVisible, resolveCall, type Visibility } from './visibility.js';

export interface GatewayDeps {
  // The ids of the installation key `gateway`.
  sources: readonly string[];
  // Where the MCP endpoint of a source is now; undefined: nowhere.
  targetOf(id: string): PartTarget | undefined;
  lists: SourceLists;
  client: PartClient;
  log: Log;
}

// no_access: auth gives this caller no token of the source.
type Miss = 'no_access' | 'no_token' | 'not_served' | PartFailureKind | 'rpc_error';
type Source =
  | { ok: true; id: string; target: PartTarget; token: string; tools: MergedTools }
  | { ok: false; id: string; miss: Miss };
type Result = Record<string, unknown>;
type Outcome = { outcome: string; source?: string; result?: Result };

const UNKNOWN_TOOL = -32602;

// The one place that decides what a caller sees: now every tool of each source.
const viewOf = async (_caller: GatewayCaller, sources: readonly string[]): Promise<Visibility> => ({
  extensions: Object.fromEntries(sources.map((id) => [id, { inMcp: true, hiddenTools: [] }])),
});

const readTools = async (
  { lists, client, log }: GatewayDeps,
  caller: GatewayCaller,
  target: PartTarget,
  token: string
) => {
  const { id } = target;
  let fresh = false;
  // No signal of the client: another request of this caller can wait for the same read.
  const read = () => ((fresh = true), client.listTools(target, token));
  const answer = await lists(caller.key, id, read);
  const [first] = answer.ok && fresh ? answer.value.rejected : [];
  if (answer.ok && first) {
    const tool = first.name?.slice(0, GATEWAY_LIMITS.nameChars);
    const count = answer.value.rejected.length;
    log.warn('mcp tools left out', { extension: id, count, reason: first.reason, tool });
  }
  return answer;
};

const sourceOf = async (deps: GatewayDeps, caller: GatewayCaller, id: string): Promise<Source> => {
  const missed = (miss: Miss): Source => {
    if (miss !== 'no_access') deps.log.warn('mcp source left out', { extension: id, reason: miss });
    return { ok: false, id, miss };
  };
  const target = deps.targetOf(id);
  if (!target) return missed('not_served');
  const token = await caller.tokenOf(id).catch(() => null);
  if (!token) return missed(token === null ? 'no_token' : 'no_access');
  const answer = await readTools(deps, caller, target, token);
  return answer.ok ? { ok: true, id, target, token, tools: answer.value } : missed(answer.kind);
};

const listFor = async (deps: GatewayDeps, caller: GatewayCaller) => {
  const view = await viewOf(caller, deps.sources);
  const on = Object.keys(view.extensions).filter((id) => view.extensions[id]?.inMcp);
  const all = await Promise.all(on.map((id) => sourceOf(deps, caller, id)));
  const read = all.flatMap((s) => (s.ok ? [{ id: s.id, tools: s.tools.tools }] : []));
  // An outage must not look like an account with no tools.
  if (read.length === 0 && all.some((s) => !s.ok && s.miss !== 'no_access'))
    throw new Error('no source gave its tools');
  const { tools, owners } = mergeTools(read);
  return tools.filter(({ name }) => isVisible(view, owners.get(name) ?? '', name));
};

const failedWith = (text: string): Result => ({ isError: true, content: [{ type: 'text', text }] });

const wordsOf = (id: string, kind: PartFailureKind): string => {
  if (kind === 'timeout')
    return `No answer in ${GATEWAY_LIMITS.callMs / 1000} s. The call can still take effect.`;
  if (kind === 'too_large') return 'The call ran, but its answer is too large. Ask for less.';
  if (kind === 'refused') return `${id} refused the call.`;
  return `${id} gave no answer. The call can still take effect.`;
};

const outcomeOf = (id: string, failure: PartFailure): Outcome => {
  const { kind } = failure;
  if (kind !== 'rpc_error') return { outcome: kind, result: failedWith(wordsOf(id, kind)) };
  if (failure.error.code === UNKNOWN_TOOL) return { outcome: 'unknown_tool' };
  return { outcome: kind, result: failedWith(failure.error.message) };
};

// Each listed name starts with the id of its source and an id has no "_", so one list is enough.
const callFor = async (
  deps: GatewayDeps,
  caller: GatewayCaller,
  [name, args, signal]: [name: string, args: Result, signal: AbortSignal]
): Promise<Outcome> => {
  const [id = ''] = name.split('_', 1);
  const view = await viewOf(caller, deps.sources);
  if (!isVisible(view, id, name)) return { outcome: 'unknown_tool' };
  const from = await sourceOf(deps, caller, id);
  if (!from.ok && from.miss === 'no_access') return { outcome: from.miss, source: id };
  if (!from.ok) {
    const result = failedWith(`${id} is not available now. The call was not sent.`);
    return { outcome: from.miss, source: id, result };
  }
  if (resolveCall(from.tools.owners, view, name) !== id)
    return { outcome: 'unknown_tool', source: id };
  const answer = await deps.client.callTool(from.target, from.token, name, args, signal);
  if (!answer.ok) return { source: id, ...outcomeOf(id, answer) };
  const outcome = answer.value['isError'] === true ? 'tool_error' : 'ok';
  return { outcome, source: id, result: answer.value };
};

const bytesOf = (value: unknown) => Buffer.byteLength(JSON.stringify(value) ?? '');

// The two callbacks of the merged endpoint for one request of one caller.
export const gatewayCalls = (
  deps: GatewayDeps,
  caller: GatewayCaller
): Pick<GatewayHandlerOptions, 'list' | 'call'> => ({
  list: () => listFor(deps, caller),
  call: async (_request, name, args, signal) => {
    const start = performance.now();
    const { outcome, source, result } = await callFor(deps, caller, [name, args, signal]);
    deps.log.event('mcp.gateway.call', {
      'gen_ai.tool.name': name.slice(0, GATEWAY_LIMITS.nameChars),
      'agentage.source': source ?? null,
      'agentage.outcome': outcome,
      'agentage.duration_ms': Math.round(performance.now() - start),
      'agentage.bytes_in': bytesOf(args),
      'agentage.bytes_out': bytesOf(result),
    });
    return result;
  },
});
