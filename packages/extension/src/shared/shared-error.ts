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
  | 'FORBIDDEN';

export class SharedError extends Error {
  override readonly name = 'SharedError';

  constructor(
    readonly code: SharedErrorCode,
    message: string
  ) {
    super(message);
  }
}
