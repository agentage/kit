import { createHash, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type RequestHandler, type Response } from 'express';
import { fail, SERVICE_HEADER } from '@agentage/extension/internal';
import { type DataFile } from './data-file.js';

// The header name is defined once, in the client that sends it.
export { SERVICE_HEADER };

// service: the serving process of an extension; migrate: only its migrate job.
export type KeyKind = 'service' | 'migrate';
export type KeyMatch = { service: string; ext: string; kind: KeyKind };
export type KeyRing = readonly (KeyMatch & { digest: Buffer })[];

const digestOf = (text: string): Buffer => createHash('sha256').update(text, 'utf8').digest();

const readKey = async (dir: string, service: string, kind: KeyKind): Promise<Buffer> => {
  const path = join(dir, service);
  const text = await readFile(path, 'utf8').catch(() => {
    throw new Error(`the ${kind} key of ${service} is missing: ${path}`);
  });
  if (!/^[0-9a-f]{32,256}$/.test(text.trim()))
    throw new Error(`the ${kind} key of ${service} is not 32 to 256 hex`);
  return digestOf(text.trim());
};

// Two keys for each service of data.json; a missing, short or repeated key stops the start.
export const loadKeys = async (
  file: DataFile,
  dirs: { keysDir: string; migrateKeysDir: string }
): Promise<KeyRing> => {
  const ring = [];
  const kinds = [
    ['service', dirs.keysDir],
    ['migrate', dirs.migrateKeysDir],
  ] as const;
  for (const [service, { ext }] of Object.entries(file.services))
    for (const [kind, dir] of kinds)
      ring.push({ service, ext, kind, digest: await readKey(dir, service, kind) });
  if (new Set(ring.map((k) => k.digest.toString('hex'))).size !== ring.length)
    throw new Error('two data keys are the same');
  return ring;
};

// Every held key is compared in constant time, with no early exit.
export const matchKey = (ring: KeyRing, sent: string | undefined): KeyMatch | undefined => {
  const digest = digestOf(sent ?? '');
  let found: KeyMatch | undefined;
  for (const { digest: held, ...key } of ring) if (timingSafeEqual(held, digest)) found = key;
  return found;
};

// One answer for a missing, a wrong and an other-kind key: the caller learns nothing more.
export const requireKey =
  (ring: KeyRing, kind: KeyKind): RequestHandler =>
  (req, res, next) => {
    const match = matchKey(ring, req.get(SERVICE_HEADER));
    if (match?.kind !== kind) throw fail('UNAUTHORIZED', `Needs a ${kind} key`);
    res.locals['dataCaller'] = match;
    next();
  };

export const keyOf = (res: Response): KeyMatch => res.locals['dataCaller'] as KeyMatch;
