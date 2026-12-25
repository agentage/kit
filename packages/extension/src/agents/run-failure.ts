import { messageOf } from '../log/log.js';
import { RUN_ERRORS } from './run-event.schema.js';
import { type RunResult } from './runner.types.js';

const MESSAGE_CHARS = 200;

// Its message is safe to store: fixed words, a status, or the text of a hook of the host.
export class RunFailure extends Error {
  constructor(
    readonly error: NonNullable<RunResult['error']>,
    message: string
  ) {
    super(message);
  }
}

export const httpFailure = (status: number): RunFailure => {
  const said = status === 401 || status === 403 ? 'refused the key' : 'answered with an error';
  if (status === 429)
    return new RunFailure('limit', 'the model endpoint is at its limit (HTTP 429)');
  return new RunFailure('model', `the model endpoint ${said} (HTTP ${status})`);
};

export const hookFailure = (err: unknown, key?: string): RunFailure => {
  const { code } = Object(err) as { code?: unknown };
  const text = key ? messageOf(err).replaceAll(key, '***') : messageOf(err);
  const error = RUN_ERRORS.find((known) => known === code) ?? 'engine';
  return new RunFailure(error, text.slice(0, MESSAGE_CHARS));
};

// The text of an unknown error can quote the request or the answer, so it is not repeated.
export const failureOf = (err: unknown): RunFailure =>
  err instanceof RunFailure ? err : new RunFailure('engine', 'the engine failed');
