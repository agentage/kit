import { type GatewayHandlerOptions, type GatewayListedTool } from '@agentage/extension/internal';
import { type GatewayCaller, isLimit } from './caller.js';
import { allOf, isVisible, seenBy, type ViewDeps, type Visibility } from './caller-view.js';
import { GATEWAY_LIMITS } from './limits.js';
import { type PartFailureKind } from './part-answer.js';
import { type PartClient, type PartFailure, type PartTarget } from './part-client.js';
import { type KeptAnswers, type SourceLists } from './source-lists.js';

export interface GatewayDeps extends ViewDeps {
  // Where the MCP endpoint of a source is now; undefined: nowhere.
  targetOf(id: string): PartTarget | undefined;
  lists: SourceLists;
  // The instructions of the sources.
  texts: KeptAnswers<string>;
  client: PartClient;
}

// no_access: auth gives this caller no token of the source.
type Miss =
  'no_access' | 'no_token' | 'rate_limited' | 'not_served' | PartFailureKind | 'rpc_error';
// limit: why there is no token now, as the client gets it.
type Missed = { ok: false; id: string; miss: Miss; limit?: unknown };
type Opened = { ok: true; id: string; target: PartTarget; token: string };
type Source = (Opened & { tools: GatewayListedTool[] }) | Missed;
type Result = Record<string, unknown>;
type Outcome = { outcome: string; source?: string; result?: Result };

const UNKNOWN_TOOL = -32602;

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

const missed = ({ log }: GatewayDeps, id: string, miss: Miss): Missed => {
  if (miss !== 'no_access') log.warn('mcp source left out', { extension: id, reason: miss });
  return { ok: false, id, miss };
};

// Where a source is and the token of this caller for it.
export const openSource = async (
  deps: GatewayDeps,
  caller: GatewayCaller,
  id: string
): Promise<Opened | Missed> => {
  const target = deps.targetOf(id);
  if (!target) return missed(deps, id, 'not_served');
  let limit: unknown;
  const token = await caller.tokenOf(id).catch((err: unknown) => {
    if (isLimit(err)) limit = err;
    return null;
  });
  if (limit) return { ...missed(deps, id, 'rate_limited'), limit };
  if (!token) return missed(deps, id, token === null ? 'no_token' : 'no_access');
  return { ok: true, id, target, token };
};

const sourceOf = async (deps: GatewayDeps, caller: GatewayCaller, id: string): Promise<Source> => {
  const opened = await openSource(deps, caller, id);
  // Left out, it would make a cut list that looks complete.
  if (!opened.ok && opened.limit) throw opened.limit;
  if (!opened.ok) return opened;
  const answer = await readTools(deps, caller, opened.target, opened.token);
  if (!answer.ok) return missed(deps, id, answer.kind);
  return { ...opened, tools: answer.value.tools };
};

// Code units, not localeCompare: the order must not depend on the locale of the host.
const byId = (a: string, b: string) => Number(a > b) - Number(a < b);

// The order of the sources in every merged answer.
export const idsOn = (view: Visibility): string[] =>
  [...view].flatMap(([id, row]) => (row.on ? [id] : [])).sort(byId);

const listFor = async (deps: GatewayDeps, caller: GatewayCaller) => {
  const { good, limit } = await seenBy(deps, caller);
  // The view can turn on an id that is not in sources, so the list would be cut.
  if (!good && limit) throw limit;
  const view = good ?? allOf(deps);
  const all = await Promise.all(idsOn(view).map((id) => sourceOf(deps, caller, id)));
  const read = all.filter((s) => s.ok);
  // An outage must not look like an account with no tools.
  if (read.length === 0 && all.some((s) => !s.ok && s.miss !== 'no_access'))
    throw new Error('no source gave its tools');
  return read.flatMap(({ id, tools }) => tools.filter(({ name }) => isVisible(view, id, name)));
};

const failedWith = (text: string): Result => ({ isError: true, content: [{ type: 'text', text }] });

const wordsOf = (id: string, kind: PartFailureKind): string => {
  if (kind === 'timeout')
    return `No answer in ${GATEWAY_LIMITS.callMs / 1000} s. The call can still take effect.`;
  if (kind === 'too_large') return 'The call ran, but its answer is too large. Ask for less.';
  if (kind === 'refused') return `${id} refused the call.`;
  return `${id} gave no answer. The call can still take effect.`;
};

const outcomeOf = (id: string, tool: string, failure: PartFailure): Outcome => {
  const { kind } = failure;
  if (kind === 'refused' && failure.scope?.startsWith(`${id}:`)) {
    const text = `This token cannot call ${tool}: it needs ${failure.scope}.`;
    return { outcome: kind, result: failedWith(text) };
  }
  if (kind !== 'rpc_error') return { outcome: kind, result: failedWith(wordsOf(id, kind)) };
  if (failure.error.code === UNKNOWN_TOOL) return { outcome: 'unknown_tool' };
  return { outcome: kind, result: failedWith(failure.error.message) };
};

const isOwnName = (id: string, name: string): boolean =>
  name.startsWith(`${id}_`) && name.length <= GATEWAY_LIMITS.nameChars;

const isKnown = ({ sources, view }: GatewayDeps, id: string): boolean =>
  sources.includes(id) || view?.known.has(id) === true;

const notSent = (id: string): Result =>
  failedWith(`${id} is not available now. The call was not sent.`);

// No read of the list: the view has the switched-off tools, and the part answers for any other name.
const callFor = async (
  deps: GatewayDeps,
  caller: GatewayCaller,
  [name, args, signal]: [name: string, args: Result, signal: AbortSignal]
): Promise<Outcome> => {
  // An id has no "_".
  const [id = ''] = name.split('_', 1);
  const { good } = await seenBy(deps, caller);
  const open = good ? isVisible(good, id, name) : isKnown(deps, id);
  if (!isOwnName(id, name) || !open) return { outcome: 'unknown_tool' };
  if (!good) return { outcome: 'no_view', source: id, result: notSent(id) };
  const from = await openSource(deps, caller, id);
  if (!from.ok && from.miss === 'no_access') return { outcome: from.miss, source: id };
  if (!from.ok) return { outcome: from.miss, source: id, result: notSent(id) };
  const answer = await deps.client.callTool(from.target, from.token, name, args, signal);
  if (!answer.ok) return { source: id, ...outcomeOf(id, name, answer) };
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
      'agentage.sub': caller.sub() ?? null,
      'agentage.source': source ?? null,
      'agentage.outcome': outcome,
      'agentage.duration_ms': Math.round(performance.now() - start),
      'agentage.bytes_in': bytesOf(args),
      'agentage.bytes_out': bytesOf(result),
    });
    return result;
  },
});
