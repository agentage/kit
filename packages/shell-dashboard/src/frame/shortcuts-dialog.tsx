import { Dialog } from '@agentage/components/dialog';
import { Kbd } from '@agentage/components/kbd';

const KEYS: [string, string][] = [
  ['Ctrl K', 'Open the command list'],
  ['Escape', 'Close a menu, the dialog or the command list'],
  ['Arrow keys', 'Move in menus, tabs and the file tree'],
  ['Delete', 'Close the focused side panel tab'],
  ['Enter', 'Open the focused item'],
];

// The keys the shell itself handles.
export const KeyList = () => (
  <dl className="keys">
    {KEYS.map(([k, what]) => (
      <div key={k} className="contents">
        <dt>
          <Kbd>{k}</Kbd>
        </dt>
        <dd>{what}</dd>
      </div>
    ))}
  </dl>
);

// Help > Keyboard shortcuts.
export const ShortcutsDialog = ({ open, onClose }: { open: boolean; onClose: () => void }) => (
  <Dialog open={open} onOpenChange={(o) => !o && onClose()} title="Keyboard shortcuts">
    <KeyList />
  </Dialog>
);
