import { type IncomingHttpHeaders, type IncomingMessage } from 'node:http';
import { pipeline } from 'node:stream';
import { type Request, type RequestHandler, type Response, Router } from 'express';
import { AGCID_HEADER } from '../contracts/index.js';
import { type TokenCheck } from '../auth/token-check.js';
import { fail } from '../envelope/envelope.js';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { targetOf } from '../mcp-client/target-of.js';
import { guardOf } from './agent-service.js';

interface AgentForwardInput {
  pkg: ExtensionPackage;
  tokenCheck: TokenCheck;
  // The origin of the own worker; undefined: each request is a 503.
  workerUrl?: string | undefined;
}

const CONNECT_MS = 2_000;
const RETRY_AFTER = 5;
const KEEP_ALIVE_MS = 10_000;

const ASKED = [
  'authorization',
  'idempotency-key',
  'last-event-id',
  'accept',
  'content-type',
  'content-length',
  'content-encoding',
];
const ANSWERED = [
  'content-type',
  'content-length',
  'cache-control',
  'retry-after',
  'www-authenticate',
];

const pick = (headers: IncomingHttpHeaders, names: string[]): IncomingHttpHeaders =>
  Object.fromEntries(names.flatMap((n) => (headers[n] === undefined ? [] : [[n, headers[n]]])));

const isStream = ({ headers }: IncomingMessage) =>
  headers['content-type']?.startsWith('text/event-stream') === true;

const askWorker = (req: Request, res: Response, workerUrl: string) => {
  const { send, host, port, servername } = targetOf(workerUrl);
  const headers = { ...pick(req.headers, ASKED), [AGCID_HEADER]: String(res.locals['agcid']) };
  const { method, originalUrl: path } = req;
  const up = send({ host, port, servername, method, path, headers, agent: false });
  // Only the connect has a limit: an answer can stream for as long as the run.
  const timer = setTimeout(() => up.destroy(new Error('connect timeout')), CONNECT_MS);
  up.on('socket', (socket) => {
    // A machine that is gone sends no end of the stream; the probes find it.
    socket.setKeepAlive(true, KEEP_ALIVE_MS);
    socket.once('connect', () => clearTimeout(timer));
  });
  up.once('close', () => clearTimeout(timer));
  return up;
};

// Hands /agent/{id}/* to the own worker, after the same checks as `createAgentService`.
export const createAgentForward = ({ pkg, tokenCheck, workerUrl }: AgentForwardInput) => {
  const { id } = pkg.agentage;
  const streams = new Set<Response>();
  let stopped = false;
  const away = () =>
    fail('UNAVAILABLE', `the agents of ${id} do not answer: try again`, {
      retryAfter: RETRY_AFTER,
    });
  const answer = (from: IncomingMessage, res: Response) => {
    res.writeHead(from.statusCode ?? 502, pick(from.headers, ANSWERED));
    res.flushHeaders();
    pipeline(from, res, () => void streams.delete(res));
    if (!isStream(from)) return;
    if (stopped) res.end();
    else streams.add(res);
  };
  const forward: RequestHandler = (req, res, next) => {
    // The client left during the token check: its close event is over.
    if (res.destroyed) return;
    if (!workerUrl) throw away();
    const up = askWorker(req, res, workerUrl);
    up.on('response', (from) => answer(from, res));
    up.on('error', () => {
      if (!res.headersSent && !res.destroyed) next(away());
    });
    res.once('close', () => up.destroy());
    req.pipe(up);
    // The rest of a body that nobody reads would block the next request of this connection.
    up.once('close', () => req.resume());
  };
  // An open stream would hold the drain; its run goes on in the worker, and the client can resume.
  const stop = async () => {
    stopped = true;
    for (const res of streams) res.end();
  };
  const routes = Router().use('/agent/:id', guardOf({ pkg, tokenCheck }), forward);
  return { routes, stop };
};
