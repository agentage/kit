import { type Store } from '@agentage/extension';
import { describe, expect, it } from 'vitest';
import { notesOf } from './notes.js';

describe('notesOf', () => {
  it('keeps the notes of each owner in memory without a store, newest first', async () => {
    const notes = notesOf(undefined);
    await notes.add('usr_a', 'a1');
    await notes.add('usr_a', 'a2');
    await notes.add('usr_b', 'b1');
    expect((await notes.list('usr_a', 20)).map((note) => note.text)).toEqual(['a2', 'a1']);
    expect((await notes.list('usr_a', 1)).map((note) => note.text)).toEqual(['a2']);
    expect(await notes.list('usr_c', 20)).toEqual([]);
  });

  it('reads and writes the store through SQL when there is one', async () => {
    const sql: string[] = [];
    const row = { id: 7, text: 'hi', created_at: new Date(0) };
    const store = { query: async (text: string) => (sql.push(text), { rows: [row] }) };
    const notes = notesOf(store as unknown as Store);
    const note = { id: 7, text: 'hi', createdAt: '1970-01-01T00:00:00.000Z' };
    expect(await notes.add('local', 'hi')).toEqual(note);
    expect(await notes.list('local', 20)).toEqual([note]);
    expect(sql.map((text) => text.split(' ')[0])).toEqual(['insert', 'select']);
  });
});
