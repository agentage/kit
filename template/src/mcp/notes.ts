import { type Store } from '@agentage/extension';

// A part cannot import src/api, so the mcp part keeps its own copy of the api seam (api/notes.ts).
export interface Note {
  id: number;
  text: string;
  createdAt: string;
}

export interface Notes {
  list: (owner: string, limit: number) => Promise<Note[]>;
  add: (owner: string, text: string) => Promise<Note>;
}

type Row = { id: number; text: string; created_at: Date };

const toNote = (row: Row): Note => ({
  id: row.id,
  text: row.text,
  createdAt: row.created_at.toISOString(),
});

const storeNotes = (store: Store): Notes => ({
  list: async (owner, limit) => {
    const sql = 'select id, text, created_at from notes where owner = $1 order by id desc limit $2';
    return (await store.query<Row>(sql, [owner, limit])).rows.map(toNote);
  },
  add: async (owner, text) => {
    const sql = 'insert into notes (owner, text) values ($1, $2) returning id, text, created_at';
    return toNote((await store.query<Row>(sql, [owner, text])).rows[0] as Row);
  },
});

// Without the store part, notes live in this server's memory and are lost on restart.
const memoryNotes = (): Notes => {
  const all: { owner: string; note: Note }[] = [];
  return {
    list: async (owner, limit) =>
      all
        .filter((row) => row.owner === owner)
        .map((row) => row.note)
        .reverse()
        .slice(0, limit),
    add: async (owner, text) => {
      const note = { id: all.length + 1, text, createdAt: new Date().toISOString() };
      all.push({ owner, note });
      return note;
    },
  };
};

export const notesOf = (store: Store | undefined): Notes =>
  store ? storeNotes(store) : memoryNotes();
