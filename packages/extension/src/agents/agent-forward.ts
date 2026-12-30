import { type ClientRequest, type IncomingHttpHeaders, type IncomingMessage } from 'node:http';
import { pipeline } from 'node:stream';
import { type Request, type RequestHandler, type Response, Router } from 'express';
import { AGCID_HEADER } from '../contracts/index.js';
import { type TokenCheck } from '../auth/token-check.js';
import { fail } from '../envelope/envelope.js';
import { type Log } from '../log/log.js';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { targetOf } from '../mcp-client/target-of.js';
import { BODY_LIMIT } from '../server/app.js';
import { guardOf } from './agent-service.js';

interface AgentForwardInput {
  pkg: ExtensionPackage;
  log: Log;
  tokenCheck: TokenCheck;
  // The origin of the own worker; undefined: each request is a 503.
  workerUrl?: string | undefined;
  // From the connect to the headers of the answer; a test sets it short.
  answerMs?: number;
}

const CONNECT_MS = 2_000;
const ANSWER_MS = 30_000;
const RETRY_AFTER = 5;
const KEEP_ALIVE_MS = 10_000;
// The type check fails here when the limit gets another unit.
const BODY_BYTES = Number.parseInt(BODY_LIMIT satisfies `${number}mb`, 10) * 1024 * 1024;
// Node sends no framing for a body of unknown length with any other method.
const WITH_BODY = ['POST', 'PUT', 'PATCH'];

const ASKED = [
  'authorization',
  'idempotency-key',
  'last-event-id',
  'accept',
  'content-type',
  'content-length',
  'content-encoding',
  // The log of the worker names the caller from these.
  'user-agent',
  'x-client',
  'x-client-type',
  'agsid',
  'traceparent',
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

// Only the code: the message of a network error holds the address.
const codeOf = (err: unknown): string => {
  const { code } = err as { code?: unknown };
  return typeof code === 'string' ? code : 'UNKNOWN';
};

// Limits the connect and the wait for the headers: an answer can stream for as long as the run.
const limitWait = (req: Request, up: ClientRequest, answerMs: number) => {
  let timer: NodeJS.Timeout | undefined;
  const limit = (ms: number, code: string) => {
    clearTimeout(timer);
    timer = setTimeout(() => up.destroy(Object.assign(new Error(code), { code })), ms);
  };
  const waitAnswer = () => limit(answerMs, 'ANSWER_TIMEOUT');
  const end = () => {
    clearTimeout(timer);
    req.off('data', waitAnswer);
  };
  limit(CONNECT_MS, 'CONNECT_TIMEOUT');
  up.once('socket', (socket) =>
    socket.once('connect', () => {
      waitAnswer();
      // A slow upload of the client is not a slow worker.
      req.on('data', waitAnswer);
    })
  );
  up.once('response', end);
  up.once('close', end);
};

const askWorker = (req: Request, res: Response, workerUrl: string) => {
  const { send, host, port, servername } = targetOf(workerUrl);
  const headers = { ...pick(req.headers, ASKED), [AGCID_HEADER]: String(res.locals['agcid']) };
  const { method, originalUrl: path } = req;
  if (!WITH_BODY.includes(method)) delete headers['content-length'];
  const up = send({ host, port, servername, method, path, headers, agent: false });
  // A machine that is gone sends no end of the stream; the probes find it.
  up.on('socket', (socket) => void socket.setKeepAlive(true, KEEP_ALIVE_MS));
  return up;
};

const sendBody = (req: Request, up: ClientRequest) => {
  if (WITH_BODY.includes(req.method)) req.pipe(up);
  else {
    req.resume();
    up.end();
  }
  // The rest of a body that nobody reads would block the next request of this connection.
  up.once('close', () => req.resume());
};

// Hands /agent/{id}/* to the own worker, after the same checks as `createAgentService`.
export const createAgentForward = (input: AgentForwardInput) => {
  const { pkg, log, tokenCheck, workerUrl, answerMs = ANSWER_MS } = input;
  const { id } = pkg.agentage;
  const streams = new Set<Response>();
  let stopped = false;
  const away = () =>
    fail('UNAVAILABLE', `the agents of ${id} do not answer: try again`, {
      retryAfter: RETRY_AFTER,
    });
  const failed = (when: string, err: unknown) =>
    log.warn(`the worker of ${id} failed ${when} its answer`, { code: codeOf(err) });
  const answer = (from: IncomingMessage, res: Response) => {
    res.writeHead(from.statusCode ?? 502, pick(from.headers, ANSWERED));
    res.flushHeaders();
    // Before the pipeline, which closes `res`: a client that left or a stop is no failure.
    from.once('error', (err) => {
      if (!res.destroyed && !res.writableEnded) failed('in', err);
    });
    pipeline(from, res, () => void streams.delete(res));
    if (!isStream(from)) return;
    if (stopped) res.end();
    else streams.add(res);
  };
  const forward: RequestHandler = (req, res, next) => {
    // The client left during the token check: its close event is over.
    if (res.destroyed) return;
    if (stopped || !workerUrl) throw away();
    if (Number(req.headers['content-length']) > BODY_BYTES)
      throw fail('PAYLOAD_TOO_LARGE', 'Body too large');
    const up = askWorker(req, res, workerUrl);
    limitWait(req, up, answerMs);
    up.on('response', (from) => answer(from, res));
    up.on('error', (err) => {
      if (res.headersSent || res.destroyed) return;
      failed('before', err);
      next(away());
    });
    res.once('close', () => up.destroy());
    sendBody(req, up);
  };
  // An open stream would hold the drain; its run goes on in the worker, and the client can resume.
  const stop = async () => {
    stopped = true;
    for (const res of streams) res.end();
  };
  const routes = Router().use('/agent/:id', guardOf({ pkg, tokenCheck }), forward);
  return { routes, stop };
};
