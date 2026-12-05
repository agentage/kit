import { useState } from 'react';
import { useHost } from '@agentage/widget';
import { Button, Card } from '@agentage/widget/ds';

export function NotesTile() {
  const { tool, context } = useHost();
  const [answer, setAnswer] = useState('');
  // A refused call (no token on next) shows the host's reason, not an empty card.
  const load = () =>
    tool(`${context.extension}_list_notes`, { limit: 3 }).then(
      ({ notes }) => `${(notes as unknown[]).length} latest notes`,
      (error: Error) => error.message
    );
  return (
    <Card title={context.extension}>
      <Button onClick={async () => setAnswer(await load())}>load notes</Button>
      <p>{answer}</p>
    </Card>
  );
}
