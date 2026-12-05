import { z } from 'zod';
import { type ApiContext, type Store } from '@agentage/extension';
import { Note, NoteInput, NoteQuery } from '../lib/notes.schema.js';
import { notesOf } from '../lib/notes.js';

const countNotes = async (store: Store) => {
  const { rows } = await store.query<{ n: number }>('select count(*)::int as n from notes');
  const [{ n }] = rows as [{ n: number }]; // count(*) answers one row
  return n;
};

// Mounted at /api/template; openapi.json is generated from these routes.
export function create({ route, store, extension }: ApiContext) {
  const notes = notesOf(extension.store ? store : undefined);
  // On the local daemon the caller is the signed-in cli user; with nobody signed in it is null: local.
  const list = { summary: 'List my notes, newest first', input: NoteQuery, output: z.array(Note) };
  route('get', '/notes', list, (req) => notes.list(req.caller?.sub ?? 'local', req.input.limit));
  const add = { summary: 'Add a note', scope: 'write', input: NoteInput, output: Note } as const;
  route('post', '/notes', add, (req) => notes.add(req.caller?.sub ?? 'local', req.input.text));
  const pong = z.object({ msg: z.string(), notes: z.int().nullable() });
  route('get', '/ping', { summary: 'Answer pong', scope: 'public', output: pong }, async () => ({
    msg: 'pong',
    notes: extension.store ? await countNotes(store) : null,
  }));
}
