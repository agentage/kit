import { readFile } from 'node:fs/promises';
import pg from 'pg';
import * as kit from '@agentage/extension/internal';

// One row for each admin call (spec 7): who, whose data, which database and route; no SQL text or values. A forced git update (op force) puts repo, ref and the two commit ids in route.
export type AuditRecord = {
  at: Date;
  apphost: string;
  extension: string;
  database: string;
  type: 'sqlite' | 'postgres' | 'git';
  adminSub: string;
  jti: string;
  reason: string;
  targetUser: string;
  op: string;
  route: string;
  agcid: string;
};
export type AuditStore = { write: (record: AuditRecord) => Promise<void> };

const TEXTS = ['apphost', 'extension', 'database', 'type', 'admin_sub', 'jti', 'reason']
  .concat(['target_user', 'op', 'route', 'agcid'])
  .map((c) => `${c} text NOT NULL`);

// The table the estate makes in the database agentage_audit; its writer login gets INSERT only.
export const AUDIT_TABLE_SQL = `CREATE TABLE audit (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at timestamptz NOT NULL, ${TEXTS.join(', ')}, rows integer, outcome text)`;

const INSERT = `INSERT INTO audit (at, apphost, extension, database, type, admin_sub, jti, reason,
  target_user, op, route, agcid) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`;

const valuesOf = (r: AuditRecord) =>
  [r.at, r.apphost, r.extension, r.database, r.type, r.adminSub, r.jti].concat([
    r.reason,
    r.targetUser,
    r.op,
    r.route,
    r.agcid,
  ]);

const noAudit = () =>
  kit.fail('UNAVAILABLE', 'NO_AUDIT: the audit record cannot be written, so the call is refused');

export const NO_AUDIT_STORE: AuditStore = { write: () => Promise.reject(new Error('no store')) };

// Any failure of the store refuses the call: no record, no data.
export const writeAudit = (store: AuditStore, record: AuditRecord): Promise<void> =>
  store.write(record).catch(() => Promise.reject(noAudit()));

// The writer URL is read at each write, so a rotated password needs no restart; admin calls are rare.
export const pgAudit = (urlFile: string, log: kit.Log): AuditStore => ({
  write: async (record) => {
    const options = { connectionTimeoutMillis: 5_000, query_timeout: 5_000 };
    let client: pg.Client | undefined;
    try {
      // An empty URL would make pg connect with its environment defaults.
      const connectionString = (await readFile(urlFile, 'utf8')).trim();
      if (!connectionString) throw new Error('the audit URL file is empty');
      client = new pg.Client({ connectionString, ...options });
      await client.connect();
      await client.query(INSERT, valuesOf(record));
    } catch (err) {
      // A URL error can carry the password: only the code is logged.
      const code = String((err as { code?: unknown }).code ?? 'unknown');
      log.error(new Error('the audit record was not written'), { store: 'data-audit', code });
      throw err;
    } finally {
      await client?.end().catch(() => undefined);
    }
  },
});
