import { type IncomingHttpHeaders } from 'node:http';
import { isIP } from 'node:net';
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

// The host that runs a remote id: `core` or the name in the row, and its origin.
export interface RemoteHost {
  name: string;
  origin: string;
}
// The remote rows of a host: each id with the host that runs it.
export type Remote = ReadonlyMap<string, RemoteHost>;

export const FORWARD_MS = 10_000;
export const BODY_CAP = 1_000_000;
// Only these go to the remote host beside the token, the agcid and the cli version: no cookie, no client address, no Origin.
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

// The address of core with another first label: scheme, site and port stay, so a token cannot leave the site.
const siblingOf = (core: string, name: string): string | undefined => {
  const { protocol, hostname, port } = new URL(core);
  const [, ...site] = hostname.split('.');
  if (isIP(hostname) || site.length < 2 || site.includes('')) return undefined;
  const origin = `${protocol}//${[name, ...site].join('.')}${port && `:${port}`}`;
  return URL.canParse(origin) && new URL(origin).origin === origin ? origin : undefined;
};

type RemoteEnv = Pick<CloudEnv, 'core' | 'own' | 'installationFile'>;

// A throw refuses the start: a remote row needs core, and no remote is this host.
const hostFor = (id: string, name: string, { core, own, installationFile }: RemoteEnv) => {
  const at = `${installationFile}: remotes`;
  if (!core) throw new Error(`${at} need AGENTAGE_CORE_URL, which is not set`);
  if (name === 'core' && core === own) throw new Error(`${at}: AGENTAGE_CORE_URL is this host`);
  const origin = name === 'core' ? core : siblingOf(core, name);
  const row = `${at}: ${id} has the origin {${name}}`;
  if (!origin) throw new Error(`${row}, but AGENTAGE_CORE_URL is not https://<host>.<domain>`);
  if (origin === own) throw new Error(`${row}, which is this host`);
  return { name, origin };
};

export const remoteOf = (
  { remotes = [] }: Pick<CloudInstallation, 'remotes'>,
  env: RemoteEnv
): Remote | undefined =>
  remotes.length === 0
    ? undefined
    : new Map(remotes.map(({ id, origin }) => [id, hostFor(id, origin.slice(1, -1), env)]));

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

const unreachable = (name: string) =>
  fail('UNAVAILABLE', `${name} did not answer`, { retryAfter: 5 });

// /api/{id}/* of a remote id goes to its host with a token of that id; the answer comes back as sent.
export const remoteApi =
  (remote: Remote, session: CloudSession, fetcher: typeof fetch = fetch): RequestHandler =>
  async (req, res, next) => {
    const id = API.exec(req.path)?.[1];
    const host = id === undefined ? undefined : remote.get(id);
    if (id === undefined || !host) return next();
    res.locals['route'] = `/api/${id}/*`;
    const headers = await headersOf(req, id, session, res.locals['agcid']);
    const body = await bodyOf(req);
    const target = new URL(req.originalUrl, host.origin);
    if (target.origin !== host.origin) throw pathLeaves();
    const signal = AbortSignal.timeout(FORWARD_MS);
    const since = clock();
    const init = { method: req.method, headers, redirect: 'manual', signal } as const;
    const answer = await fetcher(target, { ...init, ...(body && { body }) }).catch(() => {
      throw unreachable(host.name);
    });
    // A redirect would send the browser to that host: refused (a 304 is no redirect).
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
