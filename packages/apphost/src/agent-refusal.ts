import { type ErrorRequestHandler } from 'express';
import { RunnerError } from '@agentage/extension/agents';
import { fail } from '@agentage/extension/internal';

const REFUSALS = {
  AGENT_NOT_FOUND: 'NOT_FOUND',
  RUN_NOT_FOUND: 'NOT_FOUND',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  AGENT_REFUSED: 'CONFLICT',
} as const;

export type AgentRefusal = keyof typeof REFUSALS | 'ENGINE_UNAVAILABLE';

export const refuse = (code: AgentRefusal, message: string) => {
  if (code !== 'ENGINE_UNAVAILABLE') return fail(REFUSALS[code], message, { code });
  // `fail` takes no code for a 5xx; a retry does not help here, so no Retry-After.
  return Object.assign(fail('UNAVAILABLE', message), { code, retryAfter: undefined });
};

const BY_CODE: Partial<Record<RunnerError['code'], AgentRefusal>> = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  CONFLICT: 'AGENT_REFUSED',
  NOT_FOUND: 'RUN_NOT_FOUND',
  UNAVAILABLE: 'ENGINE_UNAVAILABLE',
};

const wireError = (err: unknown): unknown => {
  const known = err instanceof RunnerError ? BY_CODE[err.code] : undefined;
  return known ? refuse(known, (err as RunnerError).message) : err;
};

export const agentErrors: ErrorRequestHandler = (err, _req, _res, next) => next(wireError(err));
