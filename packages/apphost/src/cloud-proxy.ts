import { type IncomingHttpHeaders, type IncomingMessage } from 'node:http';
import { type NextFunction, type Request, type Response } from 'express';
import { AGCID_HEADER } from '@agentage/extension/contracts';
import { fail } from '@agentage/extension/internal';
import { codedAnswer } from './answer-coded.js';
import { withoutCredentials } from './cloud-credentials.js';
import { endToEnd, pipeTo } from './proxy.js';
import { clock, mark, withTiming } from './server-timing.js';
import { type CodedCache, codingOf, plainTags, withVary } from './static-compress.js';

// e2e reads 502 for an upstream that does not answer on a cloud host (not the daemon's 503).
export const badGateway = (id: string) =>
  Object.assign(fail('UNAVAILABLE', `${id} did not answer`), {
    code: 'BAD_GATEWAY',
    status: 502,
    retryAfter: undefined,
  });

export const pathLeaves = () =>
  fail('VALIDATION_ERROR', 'path leaves the upstream', { code: 'BAD_REQUEST' });

// The x-agentage-* headers a client may send, each only in its short form (extension-platform reads the cli version).
const CLIENT_HEADERS = new Map([
  ['x-agentage-cli-version', /^\d{1,9}\.\d{1,9}\.\d{1,9}(-[0-9A-Za-z.-]{1,32})?$/],
]);

const passes = ([name, value]: [string, unknown]) =>
  !name.startsWith('x-agentage-') ||
  (typeof value === 'string' && CLIENT_HEADERS.get(name)?.test(value) === true);

// The x-agentage-* headers a client sent that may go on: the remote api rows send them to core.
export const clientHeaders = (headers: IncomingHttpHeaders): Record<string, string> =>
  Object.fromEntries(
    [...CLIENT_HEADERS.keys()].flatMap((name) => {
      const value = headers[name];
      return typeof value === 'string' && passes([name, value]) ? [[name, value]] : [];
    })
  );

// What an upstream gets: no hop header, no other client x-agentage-* header, no credential but a PAT.
export const upstreamHeaders = (headers: IncomingHttpHeaders): IncomingHttpHeaders =>
  Object.fromEntries(Object.entries(withoutCredentials(endToEnd(headers))).filter(passes));

// No upstream sets a cookie on the host origin: it would also reach auth and every sibling host.
const answerHeaders = (up: IncomingMessage, set: Record<string, string> = {}) => {
  const rest = endToEnd(up.headers);
  delete rest['set-cookie'];
  return { ...rest, ...set };
};

export interface CloudForward {
  id: string;
  // The route's path prefix (/api/{id}): a dot segment must not take the path out of it.
  prefix: string;
  upstream: string;
  headers: IncomingHttpHeaders;
  // The path sent (default: the request's own); `prefix` guards it too.
  path?: string;
  // Answer headers set over the upstream's (lower case names).
  answer?: Record<string, string>;
  // Static text of an app part: coded for a client that takes br or gzip.
  coded?: CodedCache;
}

// The upstream sends its plain form and reads its own ETag; the answer varies by Accept-Encoding.
const codedPipe = (req: Request, res: Response, to: CloudForward, pathname: string) => {
  const coding = to.coded && codingOf(req);
  if (!to.coded || !coding) return {};
  const tags = req.headers['if-none-match'];
  const sent = { 'accept-encoding': 'identity', ...(tags && { 'if-none-match': plainTags(tags) }) };
  return { sent, respond: codedAnswer(res, to.coded, coding, `${to.id} ${pathname}`) };
};

// The router's agcid (kept or minted) goes upstream, so the upstream row joins the router row.
const withAgcid = (headers: IncomingHttpHeaders, res: Response): IncomingHttpHeaders => {
  const agcid: unknown = res.locals['agcid'];
  return typeof agcid === 'string' ? { ...headers, [AGCID_HEADER]: agcid } : headers;
};

const leaves = (target: URL, origin: URL, prefix: string) =>
  target.origin !== origin.origin ||
  (target.pathname !== prefix && !target.pathname.startsWith(prefix.replace(/\/?$/, '/')));

// Streams req to the upstream origin at its own path; a path off the origin or the route is refused.
export const forwardTo = (req: Request, res: Response, next: NextFunction, to: CloudForward) => {
  const origin = new URL(to.upstream);
  const target = new URL(to.path ?? req.originalUrl, origin);
  if (leaves(target, origin, to.prefix)) return next(pathLeaves());
  const path = `${target.pathname}${target.search}`;
  // The key has no query: a client cannot make the host code one file again and again.
  const { sent, respond } = codedPipe(req, res, to, target.pathname);
  const since = clock();
  pipeTo(req, res, {
    address: to.upstream,
    path,
    headers: withAgcid({ ...upstreamHeaders(to.headers), ...sent }, res),
    answerHeaders: (answer) => {
      mark(req, 'upstream', since);
      const headers = withTiming(req, answerHeaders(answer, to.answer));
      return to.coded ? { ...headers, vary: withVary(headers['vary']) } : headers;
    },
    ...(respond && { respond }),
    failed: () => next(badGateway(to.id)),
  });
};
