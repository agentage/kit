import { AsyncLocalStorage } from 'node:async_hooks';
import { type RequestHandler } from 'express';
import { callerOf, type Caller } from './token-check.js';

const callerScope = new AsyncLocalStorage<Caller | undefined>();

// fn runs with the verified caller in scope; with none (anonymous) it runs with no caller, also inside another.
export const runAsCaller = <T>(caller: Caller | null | undefined, fn: () => T): T =>
  caller ? callerScope.run(caller, fn) : callerScope.run(undefined, fn);

// The caller of the running api or mcp handler; undefined in a worker, startup code or an anonymous call.
export const currentCaller = (): Caller | undefined => callerScope.getStore();

// The rest of the request runs with the verified caller of this request, set by the guard before.
export const callerScopeMiddleware: RequestHandler = (req, _res, next) =>
  runAsCaller(callerOf(req), () => next());
