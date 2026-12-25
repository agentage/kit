import { type ErrorRequestHandler } from 'express';
import { fail, type Failure } from '../envelope/envelope.js';
import { RunnerError } from './runner-error.js';

const REFUSALS = {
  AGENT_NOT_FOUND: 'NOT_FOUND',
  RUN_NOT_FOUND: 'NOT_FOUND',
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  AGENT_REFUSED: 'CONFLICT',
  REQUEST_NOT_OPEN: 'CONFLICT',
} as const;

export type AgentRefusal = keyof typeof REFUSALS | 'ENGINE_UNAVAILABLE';

export const refuse = (code: AgentRefusal, message: string) => {
  if (code !== 'ENGINE_UNAVAILABLE') return fail(REFUSALS[code], message, { code });
  // `fail` takes no code for a 5xx; a retry does not help here, so no Retry-After.
  return Object.assign(fail('UNAVAILABLE', message), { code, retryAfter: undefined });
};

// Of a host that does not let a run start: any 4xx or 5xx status, with the code of the host.
export interface StartRefusal {
  status: number;
  code: string;
  message: string;
  retryAfter?: number;
}

export const refusedStart = ({ message, ...refusal }: StartRefusal): Failure =>
  Object.assign(fail('CONFLICT', message), refusal);

const BY_CODE: Partial<Record<RunnerError['code'], AgentRefusal>> = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  CONFLICT: 'AGENT_REFUSED',
  NOT_FOUND: 'RUN_NOT_FOUND',
  UNAVAILABLE: 'ENGINE_UNAVAILABLE',
};

const wireError = (err: unknown): unknown => {
  if (!(err instanceof RunnerError)) return err;
  const known = err.reason === 'request-unknown' ? 'REQUEST_NOT_OPEN' : BY_CODE[err.code];
  return known ? refuse(known, err.message) : err;
};

export const agentErrors: ErrorRequestHandler = (err, _req, _res, next) => next(wireError(err));
