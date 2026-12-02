import { SharedError } from '../shared/shared-error.js';

const QUOTES: Record<string, string> = { "'": "'", '"': '"', '`': '`', '[': ']' };

// The index after a quoted run, a comment, or the one character at i.
const skip = (sql: string, i: number): number => {
  const c = sql[i] ?? '';
  const close = QUOTES[c];
  if (close) {
    const end = sql.indexOf(close, i + 1);
    return end < 0 ? sql.length : end + 1;
  }
  if (sql.startsWith('--', i)) {
    const end = sql.indexOf('\n', i);
    return end < 0 ? sql.length : end + 1;
  }
  if (sql.startsWith('/*', i)) {
    const end = sql.indexOf('*/', i + 2);
    return end < 0 ? sql.length : end + 2;
  }
  return i + 1;
};

// The text without quoted runs and comments: what is left is keywords, names and punctuation.
const bare = (sql: string): string => {
  let out = '';
  for (let i = 0; i < sql.length;) {
    const next = skip(sql, i);
    out += next === i + 1 ? sql[i] : ' ';
    i = next;
  }
  return out;
};

const badSql = (message: string) => new SharedError('BAD_SQL', message);

// prepare() compiles only the first statement and drops the rest without a word.
export const oneStatement = (sql: string): string => {
  const parts = bare(sql)
    .split(';')
    .filter((part) => part.trim() !== '');
  if (parts.length > 1) throw badSql('one statement per call: split it, or use batch for several');
  return parts[0] ?? '';
};

const CONTROL = /^\s*(begin|commit|end|rollback|savepoint|release)\b/i;

// batch owns its transaction: a step that ends or nests it would break all-or-nothing.
export const batchStep = (sql: string): void => {
  if (CONTROL.test(oneStatement(sql)))
    throw badSql('a batch step may not begin, end or nest a transaction');
};

// all, get and run never hold a transaction open: one left open would lock out every other handle.
export const plainStatement = (sql: string): void => {
  if (CONTROL.test(oneStatement(sql)))
    throw new SharedError(
      'NO_TRANSACTION',
      'BEGIN, COMMIT, END, ROLLBACK, SAVEPOINT and RELEASE are refused: use batch for a transaction'
    );
};
