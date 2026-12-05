import { AsyncLocalStorage } from 'node:async_hooks';
import { type RequestHandler } from 'express';
import { callerOf, type Caller } from './token-check.js';

interface Scope {
  caller: Caller | undefined;
  bearer: string | undefined;
}

const callerScope = new AsyncLocalStorage<Scope>();

// The token of a `Bearer <token>` header value; never logged.
const bearerIn = (authorization: string | undefined): string | undefined =>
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

// The rest of the request runs with the verified caller of this request, set by the guard before.
export const callerScopeMiddleware: RequestHandler = (req, _res, next) =>
  runAsCaller(callerOf(req), () => next(), req.get('authorization'));
