import { type Store } from './store.types.js';

// The role an owned query runs as: it owns no table and gets only the rows its policy lets through.
export const APP_ROLE = 'agentage_app';
export const OWNER_SETTING = 'agentage.owner';

// fn's queries run on one connection inside BEGIN ... COMMIT (ROLLBACK on error), each one statement only.
export type InTransaction = <T>(fn: (query: Store['query']) => Promise<T>) => Promise<T>;

export interface TransactionalStore extends Store {
  readonly transaction: InTransaction;
}

export interface OwnedStore {
  query: Store['query'];
}

// Each call is its own transaction as APP_ROLE with the owner set; role and owner end with it.
export const ownedStore = (store: TransactionalStore, sub: string): OwnedStore => ({
  query: (text, params) =>
    store.transaction(async (query) => {
      await query(`set local role ${APP_ROLE}`);
      await query(`select set_config('${OWNER_SETTING}', $1, true)`, [sub]);
      return query(text, params);
    }),
});

const BOUND = `owner_sub = current_setting(''${OWNER_SETTING}'', true)
  and current_setting(''${OWNER_SETTING}'', true) <> ''''`;

// A migration calls select agentage_own_table('notes'): the table needs an owner_sub text column.
export const OWN_TABLE_SQL = `create or replace function agentage_own_table(target regclass)
returns void language plpgsql as $fn$
declare seq regclass;
begin
  if not exists (select from pg_roles where rolname = '${APP_ROLE}') then
    begin
      create role ${APP_ROLE} nologin;
    exception when insufficient_privilege then
      raise exception '${APP_ROLE} is missing: the platform must create it and grant it to %',
        current_user using errcode = '42501';
    end;
  end if;
  if not pg_has_role(current_user, '${APP_ROLE}', 'member') then
    raise exception '${APP_ROLE} is not granted to %: the platform must grant it',
      current_user using errcode = '42501';
  end if;
  execute format('alter table %s enable row level security', target);
  execute format('alter table %s force row level security', target);
  execute format('drop policy if exists agentage_owner on %s', target);
  execute format('create policy agentage_owner on %s using (%s) with check (%s)',
    target, '${BOUND}', '${BOUND}');
  execute format('alter table %s alter column owner_sub set default
    nullif(current_setting(''${OWNER_SETTING}'', true), '''')', target);
  execute format('grant select, insert, update, delete on %s to ${APP_ROLE}', target);
  for seq in select d.objid::regclass from pg_depend d join pg_class c on c.oid = d.objid
    where d.refobjid = target and c.relkind = 'S' and d.deptype in ('a', 'i') loop
    execute format('grant usage, select on sequence %s to ${APP_ROLE}', seq);
  end loop;
end
$fn$`;
