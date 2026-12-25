import { type ErrorCode } from '../envelope/codes.js';

// Each reason with the envelope code (and so the HTTP status) that a host answers.
export const RUNNER_ERRORS = {
  'spec-invalid': 'VALIDATION_ERROR',
  'limits-over-max': 'VALIDATION_ERROR',
  'cursor-invalid': 'VALIDATION_ERROR',
  'tools-map': 'CONFLICT',
  'writes-refused': 'CONFLICT',
  'tools-mismatch': 'INTERNAL',
  'run-unknown': 'NOT_FOUND',
  'request-unknown': 'CONFLICT',
  'engine-unknown': 'UNAVAILABLE',
} as const satisfies Record<string, ErrorCode>;

export type RunnerErrorReason = keyof typeof RUNNER_ERRORS;

export class RunnerError extends Error {
  override readonly name = 'RunnerError';
  readonly code: ErrorCode;

  constructor(
    readonly reason: RunnerErrorReason,
    message: string
  ) {
    super(message);
    this.code = RUNNER_ERRORS[reason];
  }
}
