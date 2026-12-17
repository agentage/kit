import { type IncomingHttpHeaders, type OutgoingHttpHeaders } from 'node:http';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';
import { type Request } from 'express';

export type Coding = 'br' | 'gzip';

// Static text only: never an api answer, the session, mcp or a stream (BREACH, broken streams).
const TEXT =
  /^(?:text\/(?:javascript|css|html|plain|markdown)|application\/(?:javascript|json|manifest\+json)|image\/svg\+xml)(?:;|$)/i;
const MIN_BYTES = 1024;
export const MAX_BYTES = 8_000_000;
const CACHE_BYTES = 32_000_000;
const BR = { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } };
const run = { br: promisify(brotliCompress), gzip: promisify(gzip) };

// Accept-Encoding: br before gzip; `q=0` refuses one. A Range asks bytes of the identity form.
export const codingOf = (req: Request): Coding | undefined => {
  if (req.headers.range !== undefined) return undefined;
  const q = new Map<string, number>();
  for (const part of String(req.headers['accept-encoding'] ?? '').split(',')) {
    const [name = '', ...params] = part.trim().toLowerCase().split(';');
    const weight = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
    q.set(name, weight ? Number(weight.slice(2)) : 1);
  }
  return (['br', 'gzip'] as const).find((c) => (q.get(c) ?? 0) > 0);
};

export const compressible = (headers: IncomingHttpHeaders | OutgoingHttpHeaders): boolean => {
  const size = Number(headers['content-length'] ?? -1);
  return (
    TEXT.test(String(headers['content-type'] ?? '')) &&
    headers['content-encoding'] === undefined &&
    !/no-transform/i.test(String(headers['cache-control'] ?? '')) &&
    size >= MIN_BYTES &&
    size <= MAX_BYTES
  );
};

// The ETag of a coded form: one per coding, so a cache never mixes two bodies of one name.
export const codedTag = (tag: string, coding: Coding) => tag.replace(/"$/, `-${coding}"`);
// The If-None-Match the upstream reads: the coded names back to its own ETag.
export const plainTags = (value: string) => value.replace(/-(?:br|gzip)"/g, '"');

export const withVary = (vary: unknown): string => {
  const names = String(vary ?? '')
    .split(',')
    .map((n) => n.trim())
    .filter(Boolean);
  return names.some((n) => /^accept-encoding$/i.test(n) || n === '*')
    ? names.join(', ')
    : [...names, 'Accept-Encoding'].join(', ');
};

// Coded bodies kept by key (path and ETag), least recently used out first: each form costs CPU once.
export const createCodedCache = (limit = CACHE_BYTES) => {
  const kept = new Map<string, Promise<Buffer>>();
  const sizes = new Map<string, number>();
  let total = 0;
  const drop = (key: string) => {
    total -= sizes.get(key) ?? 0;
    sizes.delete(key);
    kept.delete(key);
  };
  return (key: string, coding: Coding, body: () => Promise<Buffer>): Promise<Buffer> => {
    const name = `${coding} ${key}`;
    const hit = kept.get(name);
    if (hit) {
      kept.delete(name);
      kept.set(name, hit);
      return hit;
    }
    const made = body().then((b) => run[coding](b, coding === 'br' ? BR : { level: 9 }));
    kept.set(name, made);
    made.then(
      (b) => {
        if (!kept.has(name)) return;
        sizes.set(name, b.length);
        total += b.length;
        for (const old of kept.keys()) if (total > limit && old !== name) drop(old);
      },
      () => drop(name)
    );
    return made;
  };
};
export type CodedCache = ReturnType<typeof createCodedCache>;
