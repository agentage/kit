// UNDECLARED: the own manifest lacks the entry; NO_VALUE: declared, but the host gave no value;
// INVALID: a value does not fit its declaration; UNAVAILABLE: this host serves no database;
// NO_AUTHORIZER: write access needs a Node with setAuthorizer (24.10 or later).
export type SharedErrorCode =
  'UNDECLARED' | 'NO_VALUE' | 'INVALID' | 'UNAVAILABLE' | 'NO_AUTHORIZER';

export class SharedError extends Error {
  override readonly name = 'SharedError';

  constructor(
    readonly code: SharedErrorCode,
    message: string
  ) {
    super(message);
  }
}
