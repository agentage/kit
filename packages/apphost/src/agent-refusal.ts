import { type ErrorRequestHandler } from 'express';
import { RunnerError } from '@agentage/extension/agents';
import { fail } from '@agentage/extension/internal';

const REFUSALS = {
  agent_not_found: 'NOT_FOUND',
  run_not_found: 'NOT_FOUND',
  invalid_input: 'VALIDATION_ERROR',
  agent_refused: 'CONFLICT',
  engine_unavailable: 'UNAVAILABLE',
} as const;

export type AgentRefusal = keyof typeof REFUSALS;

// The wire codes of the agent paths are lower case, which `fail` refuses as an option.
export const refuse = (code: AgentRefusal, message: string) =>
  Object.assign(fail(REFUSALS[code], message), { code, retryAfter: undefined });

const BY_CODE: Partial<Record<RunnerError['code'], AgentRefusal>> = {
  VALIDATION_ERROR: 'invalid_input',
  CONFLICT: 'agent_refused',
  NOT_FOUND: 'run_not_found',
  UNAVAILABLE: 'engine_unavailable',
};

const wireError = (err: unknown): unknown => {
  const { code, type } = (err ?? {}) as { code?: unknown; type?: unknown };
  if (err instanceof RunnerError) {
    const known = BY_CODE[err.code];
    return known ? refuse(known, err.message) : err;
  }
  if (type === 'entity.parse.failed') return refuse('invalid_input', 'Invalid JSON body');
  // The details name each bad field: only the code changes.
  return code === 'VALIDATION_ERROR' ? Object.assign(err as Error, { code: 'invalid_input' }) : err;
};

export const agentErrors: ErrorRequestHandler = (err, _req, _res, next) => next(wireError(err));
