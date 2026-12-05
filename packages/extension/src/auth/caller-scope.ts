import { AsyncLocalStorage } from 'node:async_hooks';
import { type Caller } from './token-check.js';

const callerScope = new AsyncLocalStorage<Caller>();

// fn runs with the verified caller in scope; with none (anonymous), with no caller, also inside another.
export const runAsCaller = <T>(caller: Caller | null | undefined, fn: () => T): T =>
  caller ? callerScope.run(caller, fn) : callerScope.exit(fn);

// The caller of the running api or mcp handler; undefined in a worker, startup code or an anonymous call.
export const currentCaller = (): Caller | undefined => callerScope.getStore();
