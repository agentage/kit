import { useAppHost } from '@agentage/extension/app';
import { Alert } from '@agentage/components/alert';
import { Button } from '@agentage/components/button';
import { EmptyState } from '@agentage/components/empty-state';
import { FormField } from '@agentage/components/form-field';
import { Input } from '@agentage/components/input';
import { Select } from '@agentage/components/select';
import { type FormEvent, useEffect, useState } from 'react';

interface Note {
  id: number;
  text: string;
}

const LIMITS = ['5', '20', '50'].map((value) => ({ value, label: `Show ${value}` }));

// The shell page of the extension: it reaches its own api through useAppHost().api, never fetch.
export default function App() {
  const { api } = useAppHost();
  const [notes, setNotes] = useState<Note[] | null>(null);
  const [limit, setLimit] = useState('20');
  const [text, setText] = useState('');
  const [loadError, setLoadError] = useState('');
  const [addError, setAddError] = useState('');
  const [pending, setPending] = useState(false);

  useEffect(() => {
    const fail = (err: Error) => (setLoadError(err.message), setNotes([]));
    api<Note[]>(`/notes?limit=${limit}`).then((list) => (setLoadError(''), setNotes(list)), fail);
  }, [api, limit]);

  if (!notes) return <p className="p-6">Loading</p>;

  const add = async (event: FormEvent) => {
    event.preventDefault();
    setPending(true);
    try {
      const init = { method: 'POST', headers: { 'content-type': 'application/json' } };
      const note = await api<Note>('/notes', { ...init, body: JSON.stringify({ text }) });
      setNotes([note, ...notes].slice(0, Number(limit)));
      setText('');
      setAddError('');
    } catch (err) {
      setAddError((err as Error).message); // the api validates: show its message, never repeat its rule
    }
    setPending(false);
  };

  return (
    <section className="flex max-w-xl flex-col gap-4 p-6">
      <h1 className="text-xl font-semibold">Notes</h1>
      <form className="flex flex-col gap-3" onSubmit={(event) => void add(event)}>
        <FormField label="New note" error={addError}>
          <Input value={text} error={addError !== ''} onChange={(e) => setText(e.target.value)} />
        </FormField>
        <div>
          <Button type="submit" pending={pending}>
            Add
          </Button>
        </div>
      </form>
      <FormField label="Notes on the list">
        <Select options={LIMITS} value={limit} onValueChange={setLimit} />
      </FormField>
      {loadError !== '' && <Alert variant="destructive">{loadError}</Alert>}
      {loadError === '' && notes.length === 0 && <EmptyState title="No notes yet" />}
      <ul className="flex flex-col gap-2">
        {notes.map((note) => (
          <li key={note.id}>{note.text}</li>
        ))}
      </ul>
    </section>
  );
}
