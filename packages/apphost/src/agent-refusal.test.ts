import { type Request, type Response } from 'express';
import { describe, expect, it, vi } from 'vitest';
import { RunnerError } from '@agentage/extension/agents';
import { agentErrors, refuse } from './agent-refusal.js';

const wired = (err: unknown): unknown => {
  const next = vi.fn();
  void agentErrors(err, {} as Request, {} as Response, next);
  return next.mock.calls[0]?.[0];
};

describe('a refusal of the agent paths', () => {
  it.each([
    ['AGENT_NOT_FOUND', 404],
    ['RUN_NOT_FOUND', 404],
    ['VALIDATION_ERROR', 400],
    ['AGENT_REFUSED', 409],
    ['ENGINE_UNAVAILABLE', 503],
  ] as const)('%s has the status %i and no Retry-After', (code, status) => {
    const failure = refuse(code, 'why');
    expect(failure).toMatchObject({ code, status, message: 'why' });
    expect(failure.retryAfter).toBeUndefined();
  });

  it.each([
    ['limits-over-max', 'VALIDATION_ERROR'],
    ['writes-refused', 'AGENT_REFUSED'],
    ['run-unknown', 'RUN_NOT_FOUND'],
    ['engine-unknown', 'ENGINE_UNAVAILABLE'],
  ] as const)('the runner error %s is %s with its message', (reason, code) => {
    expect(wired(new RunnerError(reason, 'why'))).toMatchObject({ code, message: 'why' });
  });

  it('passes on an internal runner error and any other error as they are', () => {
    const internal = new RunnerError('tools-mismatch', 'secret');
    const other = new Error('other');
    expect([wired(internal), wired(other), wired(undefined)]).toEqual([internal, other, undefined]);
    expect(wired(internal)).toBe(internal);
  });
});
