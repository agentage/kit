import { type IncomingMessage } from 'node:http';
import { AGCID_HEADER } from '../contracts/index.js';
import { mcpPathOf } from '../mcp/mcp-app.js';
import { KIT_VERSION } from '../tool/kit-version.js';
import { PART_CLIENT_LIMITS } from './client-limits.js';
import {
  PartError,
  type PartFailureKind,
  type PartRpcError,
  readPartAnswer,
  REQUEST_ID,
} from './part-answer.js';
import { targetOf } from './target-of.js';

// url: the full address of the MCP endpoint of the part, on this host or on another one.
export interface PartTarget {
  id: string;
  url: string;
}

export type PartFailure =
  | { ok: false; kind: PartFailureKind; scope?: string }
  | { ok: false; kind: 'rpc_error'; error: PartRpcError };

export type PartResult<T> = { ok: true; value: T } | PartFailure;

export interface PartClientOptions {
  // The request id of the router row, so the row of the part joins it.
  agcid?: string | undefined;
  // The version of the program that asks, sent in initialize; unset: that of the kit.
  version?: string;
  limits?: { listMs: number; callMs: number; answerBytes: number };
}

// Neither one throws: each failure is a PartFailure.
export interface PartClient {
  // The tools as the part listed them, not checked yet (checkTools does).
  listTools(
    target: PartTarget,
    token: string,
    signal?: AbortSignal
  ): Promise<PartResult<unknown[]>>;
  // What the part tells a model when a client opens it; '': nothing.
  instructionsOf(target: PartTarget, token: string): Promise<PartResult<string>>;
  callTool(
    target: PartTarget,
    token: string,
    name: string,
    args: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<PartResult<Record<string, unknown>>>;
}

interface Ask {
  target: PartTarget;
  token: string;
  method: string;
  params: Record<string, unknown>;
  ms: number;
  signal?: AbortSignal | undefined;
}

// upstream: the origin of the part (a route or a lane of this host) or of the host that serves it.
export const partTargetAt = (id: string, upstream: string): PartTarget => ({
  id,
  url: new URL(mcpPathOf(id), upstream).href,
});

const PROTOCOL = '2025-11-25';
const openingOf = (version: string) => ({
  protocolVersion: PROTOCOL,
  capabilities: {},
  clientInfo: { name: 'agentage', version },
});

const headersOf = (token: string, body: string, agcid: string | undefined) => ({
  authorization: `Bearer ${token}`,
  accept: 'application/json, text/event-stream',
  'accept-encoding': 'identity',
  'content-type': 'application/json',
  'content-length': Buffer.byteLength(body),
  'mcp-protocol-version': PROTOCOL,
  ...(agcid !== undefined && { [AGCID_HEADER]: agcid }),
});

// node:http and not fetch: fetch sends a POST again after a 421, and a tool call must run once.
const post = (
  { target, token, method, params }: Ask,
  agcid: string | undefined,
  signal: AbortSignal
) =>
  new Promise<IncomingMessage>((resolve, reject) => {
    const { send, host, port, servername } = targetOf(target.url);
    const { pathname, search } = new URL(target.url);
    const body = JSON.stringify({ jsonrpc: '2.0', id: REQUEST_ID, method, params });
    const headers = headersOf(token, body, agcid);
    const path = `${pathname}${search}`;
    send({ host, port, servername, method: 'POST', path, headers, agent: false, signal })
      .on('response', resolve)
      .on('error', reject)
      .end(body);
  });

const failureOf = (err: unknown, ask: Ask, deadline: AbortSignal): PartFailure => {
  if (ask.signal?.aborted) return { ok: false, kind: 'aborted' };
  if (deadline.aborted) return { ok: false, kind: 'timeout' };
  if (!(err instanceof PartError)) return { ok: false, kind: 'unreachable' };
  const { kind, scope } = err;
  return { ok: false, kind, ...(scope !== undefined && { scope }) };
};

const exchange = async (
  ask: Ask,
  { agcid, limits = PART_CLIENT_LIMITS }: PartClientOptions
): Promise<PartResult<Record<string, unknown>>> => {
  const deadline = AbortSignal.timeout(ask.ms);
  const signal = ask.signal ? AbortSignal.any([deadline, ask.signal]) : deadline;
  let res: IncomingMessage | undefined;
  try {
    res = await post(ask, agcid, signal);
    const message = await readPartAnswer(res, limits.answerBytes);
    if ('error' in message) return { ok: false, kind: 'rpc_error', error: message.error };
    return { ok: true, value: message.result };
  } catch (err) {
    return failureOf(err, ask, deadline);
  } finally {
    res?.destroy();
  }
};

export const createPartClient = (options: PartClientOptions = {}): PartClient => {
  const { listMs, callMs } = options.limits ?? PART_CLIENT_LIMITS;
  return {
    listTools: async (target, token, signal) => {
      const ask = { target, token, method: 'tools/list', params: {}, ms: listMs, signal };
      const answer = await exchange(ask, options);
      if (!answer.ok) return answer;
      const { tools } = answer.value;
      return Array.isArray(tools) ? { ok: true, value: tools } : { ok: false, kind: 'bad_answer' };
    },
    instructionsOf: async (target, token) => {
      const ms = PART_CLIENT_LIMITS.instructionsMs;
      const params = openingOf(options.version ?? KIT_VERSION);
      const ask = { target, token, method: 'initialize', params, ms };
      const answer = await exchange(ask, options);
      if (!answer.ok) return answer;
      const { instructions } = answer.value;
      return { ok: true, value: typeof instructions === 'string' ? instructions : '' };
    },
    callTool: (target, token, name, args, signal) => {
      const params = { name, arguments: args };
      return exchange({ target, token, method: 'tools/call', params, ms: callMs, signal }, options);
    },
  };
};
