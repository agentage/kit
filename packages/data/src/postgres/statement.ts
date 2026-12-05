import { type DbCall, SharedError } from '@agentage/extension/internal';
import { type PgQuery, type PgResult } from './capped-query.js';

// The service owns the transaction: a correctness rule, not the boundary (spec 8.3).
const CONTROL =
  /^(begin|start|commit|end|rollback|abort|savepoint|release|prepare\s+transaction)\b/i;
// Only DML: DO, EXPLAIN and ALTER ROLE never run, so they need no rollback to undo.
const DML = /^(\(|(select|insert|update|delete|merge|with|values|table)\b)/i;
const TAGS = new Set(['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'MERGE']);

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

// The text after the leading space and comments, as the postgres lexer skips them.
export const leadingText = (sql: string): string => {
  let at = (/^\s*/.exec(sql)?.[0] ?? '').length;
  while (sql.startsWith('--', at) || sql.startsWith('/*', at)) {
    const line = sql.indexOf('\n', at);
    at = sql.startsWith('/*', at) ? commentEnd(sql, at) : line < 0 ? sql.length : line + 1;
    at += (/^\s*/.exec(sql.slice(at))?.[0] ?? '').length;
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

const run = async (query: PgQuery, sql: string, params: DbCall['params'], keep: boolean) => {
  const done: PgResult = await query(sql, positional(params), keep);
  if (!TAGS.has(done.command)) throw notAllowed();
  return done;
};

// Spec 3.2 answers: all rows, get a row or null, run { changes }, batch { results: [{ changes }] }.
export const runStatement = async (query: PgQuery, call: DbCall): Promise<unknown> => {
  if (call.op === 'batch') {
    const results: { changes: number }[] = [];
    for (const step of call.steps ?? []) {
      const done = await run(query, checked(step.sql, 'a step'), step.params, false);
      results.push({ changes: done.rowCount ?? 0 });
    }
    return { results };
  }
  const keep = call.op !== 'run';
  const { rows, rowCount } = await run(query, checked(call.sql, call.op), call.params, keep);
  if (call.op === 'run') return { changes: rowCount ?? 0 };
  return call.op === 'get' ? (rows[0] ?? null) : rows;
};
