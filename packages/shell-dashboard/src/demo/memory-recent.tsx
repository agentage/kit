import { NavRow, NavTree } from '@agentage/components/nav-tree';
import { FileText } from 'lucide-react';
import { RECENT } from './memory-notes.js';

// The app's own list in the left panel (`Region name="nav"`), built from the library tree rows.
export const MemoryRecent = ({
  current,
  onOpen,
}: {
  current: string;
  onOpen: (p: string) => void;
}) => (
  <section aria-labelledby="memory-recent">
    <h2
      id="memory-recent"
      className="px-3 pt-1 pb-0.5 text-xs leading-[14px] font-normal text-muted-foreground"
    >
      Recent
    </h2>
    <NavTree aria-label="Recent notes">
      {RECENT.map((n) => (
        <NavRow
          key={n.path}
          className="text-row"
          icon={<FileText className="size-4" aria-hidden="true" />}
          selected={n.path === current}
          count={n.meta}
          onClick={() => onOpen(n.path)}
        >
          {n.title}
        </NavRow>
      ))}
    </NavTree>
  </section>
);
