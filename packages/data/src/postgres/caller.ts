import { createHmac } from 'node:crypto';
import { CALLER_SETTING, SUB, SharedError } from '@agentage/extension/internal';

// Spec 8.2: the value of the caller setting is '<sub>|<bind>|<hmac>'.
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

const ident = (name: string) => `"${name.replaceAll('"', '""')}"`;
const part = (n: number) => `pg_catalog.split_part(v, '|'::text, ${n})`;
const TEXT = '::pg_catalog.text';

// BEGIN ATOMIC binds each pgcrypto call by oid at create time: a function planted later is never picked.
export const callerFunctionSql = (crypto: string): string => {
  const digest = (text: string) => `${ident(crypto)}.digest(${text}, 'sha256'${TEXT})`;
  const signed = `pg_catalog.convert_to(${part(1)} || '|'${TEXT} || ${part(2)}, 'UTF8'::pg_catalog.name)`;
  const mac = `${ident(crypto)}.hmac(${signed}, k, 'sha256'${TEXT})`;
  return `create or replace function agentage.caller() returns text
language sql stable security definer set search_path = pg_catalog, agentage begin atomic
  select ${part(1)} from (select pg_catalog.current_setting('${CALLER_SETTING}'${TEXT}, true) as v) s,
    agentage.key where v ~ '${VALUE}'${TEXT} and ${part(2)} = ${BIND_SQL}
    and ${digest(part(3))} = ${digest(`pg_catalog.encode(${mac}, 'hex'${TEXT})`)};
end`;
};
