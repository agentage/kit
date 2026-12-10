import { SharedError, type SharedErrorCode } from '../shared/shared-error.js';
import { type DbCall } from './db-run.js';

export type PgRow = Record<string, unknown>;
export type PgResult = { rows: PgRow[]; rowCount: number | null; command: string };
// keep false: rows are counted and dropped (run, batch); true: kept; both stop at REPLY_CAPS.
export type PgQuery = (text: string, params?: unknown[], keep?: boolean) => Promise<PgResult>;

// Not a postgres identifier character after the word (ident_cont: letters, digits, _, $, high bytes).
const WORD_END = String.raw`(?![A-Za-z0-9_$\u0080-\uffff])`;
// The service owns the transaction: a correctness rule, not the boundary (spec 8.3).
const CONTROL = new RegExp(
  `^(begin|start|commit|end|rollback|abort|savepoint|release|prepare\\s+transaction)${WORD_END}`,
  'i'
);
const DML = new RegExp(
  `^(\\(|(select|insert|update|delete|merge|with|values|table)${WORD_END})`,
  'i'
);
const TAGS = new Set(['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'MERGE']);
// The postgres lexer's space set ([ \t\n\r\f\v]), and ';' as the parser drops empty statements.
const SKIP = /[ \t\n\r\f\v;]*/y;
// A line comment ends at \n or \r, as in the postgres lexer.
const LINE = /[^\n\r]*/y;

const notAllowed = () =>
  new SharedError(
    'NOT_ALLOWED',
    'the data service runs only SELECT, INSERT, UPDATE, DELETE, MERGE'
  );

// Postgres block comments nest: /* /* */ */ is one comment.
const commentEnd = (sql: string, from: number): number => {
  let depth = 0;
  for (let i = from; i < sql.length; i++) {
    if (sql.startsWith('/*', i)) [depth, i] = [depth + 1, i + 1];
    else if (sql.startsWith('*/', i)) [depth, i] = [depth - 1, i + 1];
    if (depth === 0) return i + 1;
  }
  return sql.length;
};

const skip = (re: RegExp, sql: string, at: number): number => {
  re.lastIndex = at;
  return at + (re.exec(sql)?.[0].length ?? 0);
};

// The text after the leading space and comments, exactly as the postgres lexer skips them.
export const leadingText = (sql: string): string => {
  let at = skip(SKIP, sql, 0);
  while (sql.startsWith('--', at) || sql.startsWith('/*', at)) {
    at = sql.startsWith('/*', at) ? commentEnd(sql, at) : skip(LINE, sql, at);
    at = skip(SKIP, sql, at);
  }
  return sql.slice(at);
};

export const transactionControl = (sql: string): boolean => CONTROL.test(leadingText(sql));

// An early refusal only: the status and tag checks after each statement are the rule.
const checked = (sql: string | undefined, op: string): string => {
  if (sql === undefined) throw new SharedError('BAD_SQL', `${op} needs sql`);
  if (transactionControl(sql))
    throw new SharedError('NO_TRANSACTION', 'The data service owns the transaction');
  if (!DML.test(leadingText(sql))) throw notAllowed();
  return sql;
};

const positional = (params: DbCall['params']): unknown[] => {
  if (params === undefined) return [];
  if (Array.isArray(params)) return params;
  throw new SharedError('BAD_SQL', 'postgres takes positional parameters ($1), not names');
};

// Postgres's own answer before the run: PREPARE takes only SELECT, INSERT, UPDATE, DELETE, MERGE.
// It accepts SELECT ... INTO too (tag SELECT): the grants refuse it (no CREATE in any schema, no TEMP).
export const serverChecked = async (query: PgQuery, sql: string, n: number): Promise<void> => {
  await query(`prepare agentage_check_${n} as ${sql}`, [], false);
};

type Step = { sql: string; params: DbCall['params']; keep: boolean; n: number };
const run = async (query: PgQuery, { sql, params, keep, n }: Step) => {
  await serverChecked(query, sql, n);
  const done: PgResult = await query(sql, positional(params), keep);
  if (!TAGS.has(done.command)) throw notAllowed();
  return done;
};

// Spec 3.2 answers: all rows, get a row or null, run { changes }, batch { results: [{ changes }] }.
export const runStatement = async (query: PgQuery, call: DbCall): Promise<unknown> => {
  if (call.op === 'batch') {
    const results: { changes: number }[] = [];
    for (const [n, step] of (call.steps ?? []).entries()) {
      const sql = checked(step.sql, 'a step');
      const done = await run(query, { sql, params: step.params, keep: false, n });
      results.push({ changes: done.rowCount ?? 0 });
    }
    return { results };
  }
  const keep = call.op !== 'run';
  const sql = checked(call.sql, call.op);
  const { rows, rowCount } = await run(query, { sql, params: call.params, keep, n: 0 });
  if (call.op === 'run') return { changes: rowCount ?? 0 };
  return call.op === 'get' ? (rows[0] ?? null) : rows;
};

// The message can echo a whole value (a cast of a 30 MB text): the reply cap is not reached by it.
const MESSAGE_MAX = 1024;
const BY_STATE: Record<string, SharedErrorCode> = { 25006: 'READ_ONLY', 42501: 'NOT_ALLOWED' };

// A postgres error as one of the kit's: a refusal keeps its code, a statement that ended is TIMEOUT, the
// rest is BAD_SQL. The message is postgres's own, cut to 1 KiB, never a parameter.
export const pgErrorOf = (err: unknown): SharedError => {
  if (err instanceof SharedError) return err;
  const { code, message } = (err ?? {}) as { code?: unknown; message?: unknown };
  const text = (typeof message === 'string' ? message : String(err)).slice(0, MESSAGE_MAX);
  if (code === '57014' || /timeout|Connection terminated/i.test(text))
    return new SharedError('TIMEOUT', text);
  return new SharedError((typeof code === 'string' && BY_STATE[code]) || 'BAD_SQL', text);
};
