import { type IncomingHttpHeaders } from 'node:http';
import { performance } from 'node:perf_hooks';

// Durations of one request for its own Server-Timing header: no id, host, token or error text.
// `exchange` is the wait for the part's token (desc hit: the router's store, miss: auth was asked);
// `upstream` is the wait for the answer headers of the part or of core.
const marks = new WeakMap<object, string[]>();

export const clock = () => performance.now();

export const mark = (req: object, name: 'exchange' | 'upstream', since: number, miss?: boolean) => {
  const desc = miss === undefined ? '' : `;desc=${miss ? 'miss' : 'hit'}`;
  const all = marks.get(req) ?? [];
  all.push(`${name};dur=${(clock() - since).toFixed(1)}${desc}`);
  marks.set(req, all);
};

// The answer headers with this request's marks added after any Server-Timing of the upstream.
export const withTiming = <T extends IncomingHttpHeaders | Record<string, string>>(
  req: object,
  headers: T
): T => {
  const own = marks.get(req);
  if (!own) return headers;
  const sent = headers['server-timing'];
  const all = [...(sent ? [String(sent)] : []), ...own].join(', ');
  return { ...headers, 'server-timing': all };
};
