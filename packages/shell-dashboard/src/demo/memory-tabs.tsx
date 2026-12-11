import { PanelTab } from '@agentage/app';
import { EmptyState } from '@agentage/components/empty-state';
import { List } from '@agentage/components/entity-list';
import { History, Link2 } from 'lucide-react';
import { NOTES } from './memory-notes.js';

const I = { className: 'i', 'aria-hidden': true } as const;
const WHO = ['you', 'claude', 'you', 'codex'];
const WHEN = ['2 h ago', 'yesterday', '3 days ago', 'last week'];

// A short fake version list; the count follows the path so notes differ.
const versionsOf = (path: string) =>
  WHEN.slice(0, 2 + (path.length % 3)).map((when, i) => ({
    id: `${path}#${i}`,
    title: `Version ${4 - i}`,
    description: `Saved by ${WHO[i]}`,
    meta: when,
  }));

const backlinksOf = (path: string) => {
  const name = (path.split('/').pop() ?? path).replace(/\.md$/, '');
  return Object.keys(NOTES)
    .filter((p) => p !== path && NOTES[p]!.body.includes(name))
    .map((p) => ({ id: p, title: p }));
};

// History is keyed by the note path (one tab per note); Backlinks follows the open note.
export const MemoryTabs = ({ path, onOpen }: { path: string; onOpen: (p: string) => void }) => (
  <>
    <PanelTab type="history" title="History" icon={<History {...I} />}>
      {(tab) => (
        <List aria-label={`Versions of ${tab.key || path}`} items={versionsOf(tab.key || path)} />
      )}
    </PanelTab>
    <PanelTab type="backlinks" title="Backlinks" icon={<Link2 {...I} />}>
      {() =>
        backlinksOf(path).length ? (
          <List aria-label="Backlinks" items={backlinksOf(path)} onOpen={onOpen} />
        ) : (
          <EmptyState title="No backlinks" description={`No note links to ${path}.`} />
        )
      }
    </PanelTab>
  </>
);
