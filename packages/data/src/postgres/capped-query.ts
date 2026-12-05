import pg from 'pg';
import { REPLY_CAPS, SharedError, sizeOf } from '@agentage/extension/internal';

export type PgRow = Record<string, unknown>;
export type PgResult = { rows: PgRow[]; rowCount: number | null; command: string };
// keep false: rows are counted and dropped (run, batch); true: kept; both stop at REPLY_CAPS.
export type PgQuery = (text: string, params?: unknown[], keep?: boolean) => Promise<PgResult>;

export const tooLarge = () =>
  new SharedError('TOO_LARGE', 'the reply is too large: ask for fewer rows');

// Each row is counted as it arrives, kept or not; past a cap none is kept and over() stops the query at the server.
const rowSink = (keep: boolean, over: () => void) => {
  const rows: PgRow[] = [];
  let [bytes, big] = [0, false];
  const add = (row: PgRow) => {
    if (big) return;
    bytes += sizeOf(row);
    if (keep) rows.push(row);
    if (rows.length <= REPLY_CAPS.maxRows && bytes <= REPLY_CAPS.maxBytes) return;
    [big, rows.length] = [true, 0];
    over();
  };
  return { rows, add, big: () => big };
};

// A query with no callback and a row listener: node-pg emits each row and keeps none itself.
export const cappedQuery = (
  client: pg.ClientBase,
  [text, values, keep]: [string, unknown[], boolean],
  over: () => void
): Promise<PgResult> =>
  new Promise((resolve, reject) => {
    const sink = rowSink(keep, over);
    const query = new pg.Query({ text, values, queryMode: 'extended' } as pg.QueryConfig);
    query.on('row', sink.add);
    query.on('end', ({ rowCount, command }) =>
      sink.big() ? reject(tooLarge()) : resolve({ rows: sink.rows, rowCount, command })
    );
    query.on('error', (err) => reject(sink.big() ? tooLarge() : err));
    client.query(query);
  });
