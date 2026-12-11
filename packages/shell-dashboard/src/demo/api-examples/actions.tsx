import { Region } from '@agentage/app';
import { Button } from '@agentage/components/button';

// Buttons for the page, right of the title.
export const Actions = ({ onNew }: { onNew: () => void }) => (
  <Region name="actions">
    <Button size="sm" onClick={onNew}>
      New note
    </Button>
  </Region>
);
