import { z } from 'zod';
import { type Env } from '../runtime/build-info.js';

export const MAIN_URL_ENV = 'AGENTAGE_MAIN_URL';
export const WORKER_URL_ENV = 'AGENTAGE_WORKER_URL';

// One label (the name of a service on an internal network) or this machine.
const INTERNAL_HOST = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?|127(\.\d{1,3}){3}|\[::1\])$/;

const isInternalOrigin = (value: string): boolean => {
  if (!URL.canParse(value)) return false;
  // href also has the user, the path, the query and the hash; origin has none of them.
  const { protocol, hostname, origin, href } = new URL(value);
  return protocol === 'http:' && INTERNAL_HOST.test(hostname) && href === `${origin}/`;
};

const InternalOriginSchema = z
  .string()
  .refine(isInternalOrigin)
  .transform((value) => new URL(value).origin);

// A bearer goes to this origin over plain http.
const originIn = (env: Env, name: string): string | undefined => {
  const value = env[name];
  if (!value) return undefined;
  const parsed = InternalOriginSchema.safeParse(value);
  // The value is left out: it can hold a password.
  if (!parsed.success)
    throw new Error(`${name}: not http://<service name or loopback>:<port> with no path`);
  return parsed.data;
};

// The main service of this extension, and its own worker.
export const mainUrlOf = (env: Env) => originIn(env, MAIN_URL_ENV);
export const workerUrlOf = (env: Env) => originIn(env, WORKER_URL_ENV);
