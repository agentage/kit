import { createHmac } from 'node:crypto';
import { SharedError } from '@agentage/extension/internal';

// Spec 8.2: the setting that agentage.caller() reads; its value is '<sub>|<bind>|<hmac>'.
export const CALLER_SETTING = 'agentage.caller';
// The same rule as the user token check: no '|', so the three parts never mix.
export const SUB = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
// One transaction of one backend: its pid and now() in microseconds, rendered by postgres on both sides.
export const BIND_SQL =
  "pg_backend_pid()::text || '-' || (extract(epoch from now()) * 1000000)::bigint::text";
const BIND = /^\d{1,10}-\d{1,20}$/;
const VALUE = String.raw`^[A-Za-z0-9][A-Za-z0-9_-]{0,63}\|[0-9]{1,10}-[0-9]{1,20}\|[0-9a-f]{64}$`;

// The signed caller value of one transaction; the key is the 32 bytes of agentage.key.
export const signCaller = (key: Uint8Array, sub: string, bind: string): string => {
  if (!SUB.test(sub)) throw new SharedError('INVALID', 'The user id is not a safe value');
  if (!BIND.test(bind)) throw new Error('the transaction bind is not pid-epoch');
  if (key.byteLength !== 32) throw new Error('the database key is not 32 bytes');
  const signed = `${sub}|${bind}`;
  return `${signed}|${createHmac('sha256', key).update(signed).digest('hex')}`;
};

const part = (n: number) => `split_part(v, '|', ${n})`;
// Digests of both sides: the text compare stops at the first differing byte, a digest's place is random.
const digest = (text: string) => `agentage.digest(${text}, 'sha256')`;

// Run as agentage_guard (idempotent), so guard owns it and only guard reads agentage.key.
export const CALLER_FUNCTION_SQL = `create or replace function agentage.caller() returns text
language sql stable security definer set search_path = pg_catalog, agentage as $fn$
  select ${part(1)} from (select current_setting('${CALLER_SETTING}', true) as v) s, agentage.key
  where v ~ '${VALUE}' and ${part(2)} = ${BIND_SQL}
    and ${digest(part(3))} = ${digest(`encode(agentage.hmac(convert_to(${part(1)} || '|' || ${part(2)}, 'UTF8'), k, 'sha256'), 'hex')`)}
$fn$`;

const ident = (name: string) => `"${name.replaceAll('"', '""')}"`;
const literal = (text: string) => `'${text.replaceAll("'", "''")}'`;

// Spec 8.2 owned-table rule, run as the owner role; (select ...) makes caller() one check per statement.
export const ownedTableSql = (table: string, adminRole: string): string => {
  const [t, admin] = [`public.${ident(table)}`, literal(adminRole)];
  const rule = `owner = (select agentage.caller()) or current_user = ${admin}`;
  return [
    `alter table ${t} add column if not exists owner text not null default agentage.caller(),
      enable row level security, force row level security`,
    // An owner column of the author's keeps no default or NULL of its own.
    `alter table ${t} alter column owner set default agentage.caller(), alter column owner set not null`,
    `drop policy if exists agentage_owner on ${t}`,
    `create policy agentage_owner on ${t} as restrictive using (${rule}) with check (${rule})`,
    `drop policy if exists agentage_all on ${t}`,
    `create policy agentage_all on ${t} using (true) with check (true)`,
  ].join(';\n');
};
