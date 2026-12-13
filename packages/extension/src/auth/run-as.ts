import { readFile } from 'node:fs/promises';
import { type Env } from '../runtime/build-info.js';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';
import { systemGrantOf } from '../shared/declared.js';
import { SharedError } from '../shared/shared-error.js';
import {
  ACTOR_RUN,
  ACTOR_USER,
  actorClient,
  type ActorAccess,
  type ActorClient,
  type Grant,
} from './actor-client.js';
import { actorTokens, type ActorTokens } from './actor-tokens.js';
import { currentActor, currentCaller, runAsActor, type ActorScope } from './caller-scope.js';

export const ACTOR_ENV = { keyFile: 'AGENTAGE_ACTOR_KEY_FILE' } as const;

export interface RunAsOptions {
  // A stable id of the job, for the audit of auth: auth admits 3 run ids for a user in 5 minutes.
  run: string;
}

export interface RunAs {
  // fn runs with sub as the caller of ctx.db(); only in a part the manifest grants, never in a request.
  runAs<T>(sub: string, options: RunAsOptions, fn: () => T | Promise<T>): Promise<T>;
  // Asks auth if sub granted this extension; mints nothing.
  grantFor(sub: string): Promise<Grant>;
}

// How the part gets tokens: auth with the actor key in the cloud; a host may give another (local).
export interface Actor {
  client: Pick<ActorClient, 'grant'>;
  tokens: ActorTokens;
  // A host that serves one user (a machine) refuses any other before fn runs.
  admit?: (sub: string) => void;
}
export type ActorSource = () => Promise<Actor>;

const fault = (code: 'FORBIDDEN' | 'NOT_ALLOWED' | 'INVALID' | 'UNAVAILABLE', why: string) =>
  new SharedError(code, `runAs: ${why}`);

// The key file is read on the first use; no file is UNAVAILABLE with the reason, never a start failure.
export const actorFromEnv = (env: Env, ext: string, issuer: string): ActorSource => {
  let made: Promise<Actor> | undefined;
  const make = async (): Promise<Actor> => {
    const file = env[ACTOR_ENV.keyFile];
    if (!file)
      throw fault(
        'UNAVAILABLE',
        `${ACTOR_ENV.keyFile} is not set: the host gives no actor key to this part`
      );
    if (!/^https?:\/\/[^/]/.test(issuer)) throw fault('UNAVAILABLE', 'AGENTAGE_ISSUER is not set');
    const key = (await readFile(file, 'utf8').catch(() => '')).trim();
    if (!/^[0-9a-f]{32,256}$/.test(key))
      throw fault(
        'UNAVAILABLE',
        `${ACTOR_ENV.keyFile}: the key cannot be read or is not 32 to 256 lower-case hex`
      );
    const client = actorClient({ issuer: issuer.replace(/\/+$/, ''), ext, key });
    return { client, tokens: actorTokens(client) };
  };
  // A failed read is not kept: the next call reads the file again.
  return () => (made ??= make().catch((err: unknown) => ((made = undefined), Promise.reject(err))));
};

export const checkUser = (sub: string): void => {
  if (!ACTOR_USER.test(sub))
    throw fault('INVALID', 'the user id is a letter or digit, then up to 63 of A-Z a-z 0-9 _ -');
};

// The checks that need no manifest and no host: no request in scope, not nested, the ids of auth.
export const checkRunAs = (sub: string, run: string | undefined): void => {
  if (currentCaller())
    throw fault('NOT_ALLOWED', 'a user request is in scope; runAs is for a worker');
  if (currentActor()) throw fault('NOT_ALLOWED', 'runAs inside runAs');
  checkUser(sub);
  if (!ACTOR_RUN.test(run ?? ''))
    throw fault('INVALID', 'run is a letter or digit, then up to 63 of A-Z a-z 0-9 . _ -');
};

const NO_ACTOR: ActorSource = () =>
  Promise.reject(fault('UNAVAILABLE', 'this host gives no actor to the part'));

// The verb of a call, bound by the manifest: a read may use write, a write never more than granted.
const accessIn = (scopes: string[], id: string, need: ActorAccess): ActorAccess => {
  if (scopes.includes(`${id}:${need}`)) return need;
  if (need === 'read' && scopes.includes(`${id}:write`)) return 'write';
  throw new SharedError('FORBIDDEN', `runAs: the manifest system grant has no ${id}:${need}`);
};

export const runAsOf = (
  pkg: ExtensionPackage,
  part: string,
  source: ActorSource = NO_ACTOR
): RunAs => {
  const id = pkg.agentage.id;
  const granted = () => {
    const grant = systemGrantOf(pkg.agentage);
    if (!grant?.parts.includes(part as never))
      throw fault('FORBIDDEN', `the manifest system grant names no part ${part}`);
    return grant;
  };
  return {
    runAs: async (sub, options, fn) => {
      const { scopes } = granted();
      checkRunAs(sub, options?.run);
      const actor = await source();
      actor.admit?.(sub);
      let ended = false;
      const scope: ActorScope = {
        sub,
        token: async (need) => {
          if (ended) throw fault('NOT_ALLOWED', 'this runAs has ended');
          return actor.tokens.token(sub, accessIn(scopes, id, need), options.run);
        },
      };
      try {
        return await runAsActor(scope, fn);
      } finally {
        ended = true;
      }
    },
    grantFor: async (sub) => {
      granted();
      checkUser(sub);
      return (await source()).client.grant(sub);
    },
  };
};
