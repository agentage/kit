export type SharedErrorCode =
  | 'UNDECLARED'
  | 'NO_VALUE'
  | 'INVALID'
  | 'UNAVAILABLE'
  | 'NO_AUTHORIZER'
  | 'BAD_NAME'
  | 'BAD_SQL'
  | 'NOT_ALLOWED'
  | 'READ_ONLY'
  | 'TIMEOUT'
  | 'TOO_LARGE'
  | 'NO_TRANSACTION'
  | 'BUSY'
  | 'QUOTA'
  | 'NO_CALLER'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'LOCAL_ADMIN'
  | 'CONSENT_NEEDED'
  | 'RATE_LIMITED';

export class SharedError extends Error {
  override readonly name = 'SharedError';
  // RATE_LIMITED only: the seconds auth asked to wait.
  readonly retryAfterS?: number;

  constructor(
    readonly code: SharedErrorCode,
    message: string,
    options: { retryAfterS?: number } = {}
  ) {
    super(message);
    if (options.retryAfterS !== undefined) this.retryAfterS = options.retryAfterS;
  }
}

// By name and code: two copies of the kit in one process have two SharedError classes.
export const isSharedError = (err: unknown, code?: SharedErrorCode): err is SharedError => {
  if (typeof err !== 'object' || err === null) return false;
  const { name, code: own } = err as { name?: unknown; code?: unknown };
  return name === 'SharedError' && typeof own === 'string' && (code === undefined || own === code);
};
