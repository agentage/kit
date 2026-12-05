-- Applied once, only on an empty store. The local daemon calls with no user: its notes are owned by local.
insert into notes (owner, text) values ('local', 'The first note, from seeds/001-note.sql');
