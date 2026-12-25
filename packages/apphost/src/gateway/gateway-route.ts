import { Readable } from 'node:stream';
import { type ReadableStream } from 'node:stream/web';
import { type Request as HostRequest, type RequestHandler } from 'express';
import {
  createGatewayHandler,
  type Log,
  MCP_PATH,
  sendWebAnswer,
} from '@agentage/extension/internal';
import { type CloudDiscovery } from '../cloud-discovery.js';
import { ROOT_RESOURCE } from '../cloud-records.js';
import { type CloudSession } from '../cloud-session.js';
import { bareHeaders } from '../cloud-swap.js';
import { PROGRAM_VERSION } from '../program-version.js';
import { partRoute } from '../route-of.js';
import { callerOf } from './caller.js';
import { gatewayCalls } from './gateway-calls.js';
import { createPartClient, localPartTarget } from './part-client.js';
import { createSourceLists } from './source-lists.js';

const INFO = { name: 'agentage', version: PROGRAM_VERSION };
const OPEN = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' };

export interface GatewayRouteOptions {
  own: string;
  sources: readonly string[];
  discovery: Pick<CloudDiscovery, 'current'>;
  session: Pick<CloudSession, 'forward'>;
  log: Log;
}

// The document a 401 of /mcp names. No scopes: auth does not offer the scopes of every source.
export const gatewayDocument = (own: string, issuer: string | null): RequestHandler => {
  const { origin } = new URL(own);
  const document = {
    resource: `${origin}${MCP_PATH}`,
    authorization_servers: [issuer],
    bearer_methods_supported: ['header'],
  };
  return (req, res, next) => {
    if (req.method !== 'GET' || req.path !== `${ROOT_RESOURCE}${MCP_PATH}`) return next();
    res.set(OPEN).json(document);
  };
};

// Without the credential: nothing behind the handler can pass it on.
const webRequestOf = (req: HostRequest, signal: AbortSignal): Request => {
  const sent = Object.entries(bareHeaders(req.headers));
  const headers = sent.filter((h): h is [string, string] => typeof h[1] === 'string');
  // Request throws for TRACE: any other method is a 405, as GET is.
  const method = ['POST', 'OPTIONS'].includes(req.method) ? req.method : 'GET';
  const init = { method, headers, signal };
  const url = `http://host${MCP_PATH}`;
  if (req.method !== 'POST') return new Request(url, init);
  const body = Readable.toWeb(req) as ReadableStream<Uint8Array>;
  return new Request(url, { ...init, body, duplex: 'half' } as RequestInit);
};

// ANY /mcp, the exact path: the tools of every source of the installation as one MCP server.
export const gatewayRoute = (o: GatewayRouteOptions): RequestHandler => {
  const { origin } = new URL(o.own);
  const lists = createSourceLists();
  const targetOf = (id: string) => {
    const route = partRoute(o.discovery.current().routes, id, 'mcp', 'public');
    return route && localPartTarget(id, route.upstream);
  };
  return async (req, res, next) => {
    if (req.path !== MCP_PATH) return next();
    res.locals['route'] = MCP_PATH;
    res.set('Cache-Control', 'no-store');
    const gone = new AbortController();
    res.on('close', () => void (res.writableFinished || gone.abort()));
    const caller = callerOf(o.session, origin, req);
    // One source is enough: auth checks the credential first, then what it opens.
    if (req.method === 'POST') await caller.tokenOf(o.sources[0] ?? '');
    const client = createPartClient({ agcid: res.locals['agcid'] as string | undefined });
    const calls = gatewayCalls({ ...o, targetOf, lists, client }, caller);
    const answer = await createGatewayHandler({ info: INFO, log: o.log, ...calls })(
      webRequestOf(req, gone.signal)
    );
    // A refused body is not read to its end, so the connection cannot take another request.
    if (!req.complete) res.set('Connection', 'close');
    await sendWebAnswer(answer, res, true);
  };
};
