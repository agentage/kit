-- Applied in order by the api image's migrate job, before the rollout. Never edit a file that ran: add 002-*.sql.
create table if not exists notes (
  id          int generated always as identity primary key,
  owner       text not null,
  text        text not null,
  created_at  timestamptz not null default now()
);
create index if not exists notes_owner_id on notes (owner, id desc);
