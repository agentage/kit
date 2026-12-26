import { AsyncLocalStorage } from 'node:async_hooks';
import type { RequestHandler } from 'express';
import { type ActorAccess } from './actor-client.js';
import { callerOf, type Caller } from './token-check.js';

// A ctx.runAs call: the user it works for, and a getter of its token; the token never leaves the kit.
export interface ActorScope {
  readonly sub: string;
  token(access: ActorAccess): Promise<string>;
}

interface Scope {
  caller: Caller | undefined;
  bearer: string | undefined;
  actor?: ActorScope;
}

const callerScope = new AsyncLocalStorage<Scope>();

// The token of a `Bearer <token>` header value; never logged.
export const bearerIn = (authorization: string | undefined): string | undefined =>
  /^bearer (\S+)$/i.exec(authorization ?? '')?.[1];

// fn runs with the verified caller in scope; with none (anonymous) it runs with no caller, also inside another.
// authorization is the header the caller was verified by; its bearer rides beside the caller.
export const runAsCaller = <T>(
  caller: Caller | null | undefined,
  fn: () => T,
  authorization?: string
): T =>
  callerScope.run(
    caller ? { caller, bearer: bearerIn(authorization) } : { caller: undefined, bearer: undefined },
    fn
  );

// The caller of the running api or mcp handler; undefined in a worker, startup code or an anonymous call.
export const currentCaller = (): Caller | undefined => callerScope.getStore()?.caller;

// The raw bearer of the verified request, for the data service; internal, never on a Caller.
export const currentBearer = (): string | undefined => callerScope.getStore()?.bearer;

// fn runs for one granted user with no caller: never a user request, so currentCaller() stays undefined.
export const runAsActor = <T>(actor: ActorScope, fn: () => T): T =>
  callerScope.run({ caller: undefined, bearer: undefined, actor }, fn);

// The runAs call in scope; undefined in a user request and outside runAs.
export const currentActor = (): ActorScope | undefined => callerScope.getStore()?.actor;

// The rest of the request runs with the verified caller of this request, set by the guard before.
export const callerScopeMiddleware: RequestHandler = (req, _res, next) =>
  runAsCaller(callerOf(req), () => next(), req.get('authorization'));
