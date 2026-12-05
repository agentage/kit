import { useAppHost } from '@agentage/extension/app';
import { Button } from '@agentage/components/button';
import { useState } from 'react';

interface Note {
  id: number;
  text: string;
}

// The shell page of the extension: it reaches its own api through useAppHost().api, never fetch.
export default function App() {
  const { api } = useAppHost();
  const [notes, setNotes] = useState<Note[]>([]);
  const [error, setError] = useState('');
  const load = async () => {
    try {
      setNotes(await api<Note[]>('/notes'));
      setError('');
    } catch (err) {
      setError(String((err as { code?: string }).code ?? err));
    }
  };
  return (
    <section className="flex max-w-xl flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">template</h1>
      <Button onClick={() => void load()}>Load notes</Button>
      <ul className="flex flex-col gap-2">
        {notes.map((note) => (
          <li key={note.id}>{note.text}</li>
        ))}
      </ul>
      <p aria-live="polite" className="min-h-6">
        {error}
      </p>
    </section>
  );
}
