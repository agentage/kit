import { z } from 'zod';
import { type Env } from '../runtime/build-info.js';

export const MAIN_URL_ENV = 'AGENTAGE_MAIN_URL';

// One label (the name of a service on an internal network) or this machine.
const INTERNAL_HOST = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?|127(\.\d{1,3}){3}|\[::1\])$/;

const isInternalOrigin = (value: string): boolean => {
  if (!URL.canParse(value)) return false;
  // href also has the user, the path, the query and the hash; origin has none of them.
  const { protocol, hostname, origin, href } = new URL(value);
  return protocol === 'http:' && INTERNAL_HOST.test(hostname) && href === `${origin}/`;
};

const MainUrlSchema = z
  .string()
  .refine(isInternalOrigin)
  .transform((value) => new URL(value).origin);

// The origin of the main service of this extension; a bearer goes there over plain http.
export const mainUrlOf = (env: Env): string | undefined => {
  const value = env[MAIN_URL_ENV];
  if (!value) return undefined;
  const parsed = MainUrlSchema.safeParse(value);
  // The value is left out: it can hold a password.
  if (!parsed.success)
    throw new Error(`${MAIN_URL_ENV}: not http://<service name or loopback>:<port> with no path`);
  return parsed.data;
};
