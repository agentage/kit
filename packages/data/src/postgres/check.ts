import type pg from 'pg';
import { SIGNALS, WRITERS } from '@agentage/extension/internal';
import { GUARD_LOGIN, type PgRoles } from '../pg-logins.js';

// The guard's copy of the owned-table rule (ownedTableSql): every served table must match it exactly. The
// logins hold the grants of 8.1 only, and are plain roles.
export const RULE_REF = 'rule_ref';
// What the app and admin logins hold on each served table: exactly the DML set.
const DML = '{SELECT,INSERT,UPDATE,DELETE}';
const ALL_TABLE = `${DML.slice(0, -1)},TRUNCATE,REFERENCES,TRIGGER,MAINTAIN}`;

const SYSTEM = "n.nspname in ('information_schema', 'agentage') or n.nspname ~ '^pg_'";
// $1 guard, $2 owner, $3 app, $4 admin, $5 lockdown functions; one row of each finding.
const ROLES = `ids as (select (select oid from pg_catalog.pg_roles where rolname = $1) as guard,
  (select oid from pg_catalog.pg_roles where rolname = $2) as owner),
  users(r) as (values ($2::text), ($3::text), ($4::text)),
  logins(r) as (values ($3::text), ($4::text))`;
// Each schema the app or admin login can use: its tables are served, so each must be under the rule.
const SERVED = `served as (select c.oid from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace where c.relkind in ('r', 'p') and not (${SYSTEM})
  and exists (select from logins where pg_catalog.has_schema_privilege(r, n.oid, 'USAGE')))`;
const SIG = `sig as (select c.oid, row(c.relrowsecurity, c.relforcerowsecurity,
  (select row(a.atttypid, a.attnotnull, a.attcollation, a.attgenerated, a.attidentity,
      pg_catalog.pg_get_expr(d.adbin, d.adrelid)) from pg_catalog.pg_attribute a
    left join pg_catalog.pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where a.attrelid = c.oid and a.attname = 'owner' and not a.attisdropped),
  (select pg_catalog.array_agg(row(p.polname, p.polpermissive, p.polcmd, p.polroles,
      pg_catalog.pg_get_expr(p.polqual, p.polrelid), pg_catalog.pg_get_expr(p.polwithcheck, p.polrelid))
      order by p.polname) from pg_catalog.pg_policy p where p.polrelid = c.oid))::text as s
  from pg_catalog.pg_class c where c.oid in (select oid from served)
    or c.oid = 'agentage.${RULE_REF}'::pg_catalog.regclass)`;

// A function the guard may trust: owned by the guard or a superuser, and a member of pgcrypto.
export const trustedSql = (f: string, guard: string) => `(exists (select from pg_catalog.pg_depend e
  join pg_catalog.pg_extension x on x.oid = e.refobjid where e.classid = 'pg_catalog.pg_proc'::pg_catalog.regclass
  and e.objid = ${f} and e.deptype = 'e' and x.extname = 'pgcrypto') and (${guard} = (select proowner
  from pg_catalog.pg_proc where oid = ${f}) or (select r.rolsuper from pg_catalog.pg_roles r
  join pg_catalog.pg_proc p on p.proowner = r.oid where p.oid = ${f})))`;
const OWNED_BY_US = (owner: string) => `(${owner} = (select guard from ids)
  or (select rolsuper from pg_catalog.pg_roles where oid = ${owner}))`;

const TABLES = `select c.oid::pg_catalog.regclass || ' is not under the rule' from sig c, sig ref
    where ref.oid = 'agentage.${RULE_REF}'::pg_catalog.regclass and c.oid <> ref.oid and c.s <> ref.s
  union all select c.oid::pg_catalog.regclass || ' grants of ' || r from served c, logins
    where array(select p from pg_catalog.unnest('${ALL_TABLE}'::text[]) p
      where pg_catalog.has_table_privilege(r, c.oid, p)) <> '${DML}'::text[]
  union all select 'trigger ' || t.tgname || ' on ' || t.tgrelid::pg_catalog.regclass
    from pg_catalog.pg_trigger t join pg_catalog.pg_proc f on f.oid = t.tgfoid
    where not t.tgisinternal and t.tgrelid in (select oid from served)
      and (f.proowner <> (select owner from ids) or f.prosecdef)
  union all select 'sequence ' || c.oid::pg_catalog.regclass || ' grants of ' || r
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace, logins
    where c.relkind = 'S' and not (${SYSTEM}) and pg_catalog.has_schema_privilege(r, n.oid, 'USAGE')
      and pg_catalog.has_sequence_privilege(r, c.oid, 'SELECT, UPDATE')`;

// The owner and the logins of 8.1: plain roles, and members of no role. An attribute or a membership reaches past the rule.
const LOGIN_ROLES = `select 'role ' || l.r || ' is superuser or bypasses RLS' from users l
    where exists (select from pg_catalog.pg_roles p where p.rolname = l.r
      and (p.rolsuper or p.rolbypassrls))
  union all select 'role ' || l.r || ' can create roles or databases, or replicate' from users l
    where exists (select from pg_catalog.pg_roles p where p.rolname = l.r
      and (p.rolcreaterole or p.rolcreatedb or p.rolreplication))
  union all select 'role ' || p.rolname || ' is a member of ' || g.rolname
    from pg_catalog.pg_auth_members m
    join pg_catalog.pg_roles p on p.oid = m.member
    join pg_catalog.pg_roles g on g.oid = m.roleid
    where p.rolname in (select r from users)`;

const OBJECTS = `select 'security definer ' || f.oid::pg_catalog.regprocedure from pg_catalog.pg_proc f
    join pg_catalog.pg_namespace n on n.oid = f.pronamespace
    where f.prosecdef and n.nspname not in ('pg_catalog', 'agentage') and n.nspname !~ '^pg_temp_'
  union all select 'function ' || f.oid::pg_catalog.regprocedure from pg_catalog.pg_proc f
    where f.pronamespace = 'agentage'::pg_catalog.regnamespace and f.proowner <> (select guard from ids)
      and not ${trustedSql('f.oid', '(select guard from ids)')}
  union all select 'agentage.caller() calls ' || d.refobjid::pg_catalog.regprocedure
    from pg_catalog.pg_depend d where d.classid = 'pg_catalog.pg_proc'::pg_catalog.regclass
      and d.objid = 'agentage.caller()'::pg_catalog.regprocedure
      and d.refclassid = 'pg_catalog.pg_proc'::pg_catalog.regclass
      and not ${trustedSql('d.refobjid', '(select guard from ids)')}
  union all select 'extension pgcrypto owner' from pg_catalog.pg_extension
    where extname = 'pgcrypto' and not ${OWNED_BY_US('extowner')}
  union all select case c.relkind when 'm' then 'materialized view ' when 'f' then 'foreign table '
    else 'view ' end || c.oid::pg_catalog.regclass from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname not in ('pg_catalog', 'information_schema') and (c.relkind in ('m', 'f')
      or c.relkind = 'v' and exists (select from logins where pg_catalog.has_table_privilege(r, c.oid,
        'SELECT, INSERT, UPDATE, DELETE')) and not coalesce(c.reloptions && '{security_invoker=true,security_invoker=on}', false))
  union all select 'rule ' || w.rulename || ' on ' || w.ev_class::pg_catalog.regclass from pg_catalog.pg_rewrite w
    join pg_catalog.pg_class c on c.oid = w.ev_class
    where w.rulename <> '_RETURN' and c.relnamespace <> 'pg_catalog'::pg_catalog.regnamespace
  union all select 'default privileges of ' || d.defaclrole::pg_catalog.regrole || ' to PUBLIC'
    from pg_catalog.pg_default_acl d, pg_catalog.aclexplode(d.defaclacl) a
    where a.grantee = 0 and d.defaclobjtype in ('r', 'S', 'n')`;

// What only the estate superuser can do (lockdownSql, owns), and what the guard must hold alone.
const ESTATE = `select 'database owner' where (select datdba from pg_catalog.pg_database
    where datname = pg_catalog.current_database()) <> (select guard from ids)
  union all select 'schema agentage' where (select nspowner from pg_catalog.pg_namespace
    where nspname = 'agentage') <> (select guard from ids)
  union all select 'owner of agentage.' || relname from pg_catalog.pg_class
    where relnamespace = 'agentage'::pg_catalog.regnamespace and relowner <> (select guard from ids)
  union all select 'execute ' || f || ' by ' || r from pg_catalog.unnest($5::text[]) f, users
    where pg_catalog.has_function_privilege(r, f, 'execute')
  union all select 'plpgsql for ' || r from logins where pg_catalog.has_language_privilege(r, 'plpgsql', 'usage')
  union all select 'agentage.key for ' || r from users
    where pg_catalog.has_table_privilege(r, 'agentage.key', 'SELECT, INSERT, UPDATE, DELETE')
  union all select 'agentage.migrations written by ' || r from users
    where pg_catalog.has_table_privilege(r, 'agentage.migrations', 'INSERT, UPDATE, DELETE, TRUNCATE')`;

export const CHECK_SQL = `with ${ROLES}, ${SERVED}, ${SIG}
  select w from (${ESTATE} union all ${TABLES} union all ${OBJECTS} union all ${LOGIN_ROLES})
    found(w) order by 1`;

// The one check of the serve path (as the guard) and of each migration file (in its transaction).
export const catalogFindings = async (client: pg.ClientBase, roles: PgRoles): Promise<string[]> => {
  const values = [GUARD_LOGIN, roles.owner, roles.app, roles.admin, [...SIGNALS, ...WRITERS]];
  const { rows } = await client.query<{ w: string }>({ text: CHECK_SQL, values });
  return rows.map((row) => row.w);
};
