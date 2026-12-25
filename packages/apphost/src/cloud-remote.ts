import { type IncomingHttpHeaders } from 'node:http';
import { Readable } from 'node:stream';
import { type ReadableStream } from 'node:stream/web';
import { type Request, type RequestHandler } from 'express';
import { AGCID_HEADER } from '@agentage/extension/contracts';
import { fail } from '@agentage/extension/internal';
import { type CloudEnv } from './cloud-env.js';
import { type CloudInstallation } from './cloud-installation.js';
import { badGateway, clientHeaders, pathLeaves } from './cloud-proxy.js';
import { type CloudSession } from './cloud-session.js';
import { clock, mark, withTiming } from './server-timing.js';

// The remote rows of a host: ids that run on core, and core's origin.
export interface Remote {
  ids: ReadonlySet<string>;
  core: string;
}

export const FORWARD_MS = 10_000;
export const BODY_CAP = 1_000_000;
// Only these go to core beside the token, the agcid and the cli version: no cookie, no client address, no Origin.
const SENT = ['accept', 'content-type', 'if-match', 'if-none-match', 'cache-control'];
const ANSWERED = [
  'content-type',
  'etag',
  'last-modified',
  'cache-control',
  'retry-after',
  'ratelimit',
  'ratelimit-policy',
  'www-authenticate',
  'vary',
  'deprecation',
  'sunset',
];
const API = /^\/api\/([a-z][a-z0-9-]*)(?:\/|$)/;

// A throw refuses the start: a remote row needs core, and core is never this host.
export const remoteOf = (
  installation: Pick<CloudInstallation, 'remotes'>,
  env: Pick<CloudEnv, 'core' | 'own' | 'installationFile'>
): Remote | undefined => {
  const ids = new Set((installation.remotes ?? []).map((r) => r.id));
  if (ids.size === 0) return undefined;
  const at = `${env.installationFile}: remotes`;
  if (!env.core) throw new Error(`${at} need AGENTAGE_CORE_URL, which is not set`);
  if (env.core === env.own) throw new Error(`${at}: AGENTAGE_CORE_URL is this host`);
  return { ids, core: env.core };
};

const sentOf = (headers: IncomingHttpHeaders): Record<string, string> =>
  Object.fromEntries(
    SENT.flatMap((n) => (typeof headers[n] === 'string' ? [[n, headers[n]]] : []))
  );

const answeredOf = (headers: Headers): Record<string, string> =>
  Object.fromEntries(ANSWERED.flatMap((n) => (headers.has(n) ? [[n, headers.get(n)!]] : [])));

const tooLarge = () => fail('PAYLOAD_TOO_LARGE', `The body is over ${BODY_CAP} bytes`);

// The whole body, at most BODY_CAP bytes; a GET has none.
const bodyOf = async (req: Request): Promise<Buffer | undefined> => {
  if (req.method === 'GET') return undefined;
  if (Number(req.headers['content-length'] ?? 0) > BODY_CAP) throw tooLarge();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > BODY_CAP) throw tooLarge();
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
};

const headersOf = async (req: Request, id: string, session: CloudSession, agcid: unknown) => {
  const { authorization } = await session.forward(req, { id, part: 'api' });
  return {
    ...sentOf(req.headers),
    ...clientHeaders(req.headers),
    // fetch would decode a compressed answer and keep its content-encoding.
    'accept-encoding': 'identity',
    ...(typeof agcid === 'string' && { [AGCID_HEADER]: agcid }),
    ...(typeof authorization === 'string' && { authorization }),
  };
};

const unreachable = () => fail('UNAVAILABLE', 'core did not answer', { retryAfter: 5 });

// /api/{id}/* of a remote id goes to core with a token of that id; the answer comes back as sent.
export const remoteApi =
  (remote: Remote, session: CloudSession, fetcher: typeof fetch = fetch): RequestHandler =>
  async (req, res, next) => {
    const id = API.exec(req.path)?.[1];
    if (id === undefined || !remote.ids.has(id)) return next();
    res.locals['route'] = `/api/${id}/*`;
    const headers = await headersOf(req, id, session, res.locals['agcid']);
    const body = await bodyOf(req);
    const target = new URL(req.originalUrl, remote.core);
    if (target.origin !== remote.core) throw pathLeaves();
    const signal = AbortSignal.timeout(FORWARD_MS);
    const since = clock();
    const init = { method: req.method, headers, redirect: 'manual', signal } as const;
    const answer = await fetcher(target, { ...init, ...(body && { body }) }).catch(() => {
      throw unreachable();
    });
    // A redirect would send the browser to core: refused (a 304 is no redirect).
    if (answer.status >= 300 && answer.status < 400 && answer.status !== 304) {
      void answer.body?.cancel();
      throw badGateway(id);
    }
    mark(req, 'upstream', since);
    res.writeHead(answer.status, withTiming(req, answeredOf(answer.headers)));
    if (!answer.body) return void res.end();
    const stream = Readable.fromWeb(answer.body as ReadableStream<Uint8Array>);
    stream.on('error', () => res.destroy()).pipe(res);
  };
