import { type DbCall, REPLY_CAPS, SharedError, sizeOf } from '@agentage/extension/internal';
import { type PgQuery } from './pools.js';

// The service owns the transaction: a correctness rule, not the boundary (spec 8.3).
const CONTROL =
  /^(begin|start|commit|end|rollback|abort|savepoint|release|prepare\s+transaction)\b/i;
const LEAD = /^(\s|--[^\n]*(\n|$)|\/\*[\s\S]*?\*\/)*/;

export const transactionControl = (sql: string): boolean => CONTROL.test(sql.replace(LEAD, ''));

const checked = (sql: string | undefined, op: string): string => {
  if (sql === undefined) throw new SharedError('BAD_SQL', `${op} needs sql`);
  if (transactionControl(sql))
    throw new SharedError('NO_TRANSACTION', 'The data service owns the transaction');
  return sql;
};

const positional = (params: DbCall['params']): unknown[] => {
  if (params === undefined) return [];
  if (Array.isArray(params)) return params;
  throw new SharedError('BAD_SQL', 'postgres takes positional parameters ($1), not names');
};

const capped = <T>(value: T): T => {
  const many = Array.isArray(value) && value.length > REPLY_CAPS.maxRows;
  if (many || sizeOf(value) > REPLY_CAPS.maxBytes)
    throw new SharedError('TOO_LARGE', 'the reply is too large: ask for fewer rows');
  return value;
};

// Spec 3.2 answers: all rows, get a row or null, run { changes }, batch { results: [{ changes }] }.
export const runStatement = async (query: PgQuery, call: DbCall): Promise<unknown> => {
  if (call.op === 'batch') {
    const results: { changes: number }[] = [];
    for (const step of call.steps ?? []) {
      const done = await query(checked(step.sql, 'a step'), positional(step.params));
      results.push({ changes: done.rowCount ?? 0 });
    }
    return { results };
  }
  const { rows, rowCount } = await query(checked(call.sql, call.op), positional(call.params));
  if (call.op === 'run') return { changes: rowCount ?? 0 };
  return capped(call.op === 'get' ? (rows[0] ?? null) : rows);
};
