import { Chip } from '@agentage/components/chip';
import type { KeyboardEvent } from 'react';
import { outlineOf, type Note } from './memory-notes.js';

interface Props {
  path: string;
  note: Note | undefined;
  active: number;
  onHeading: (i: number) => void;
}

const tocKey = (e: KeyboardEvent<HTMLElement>, n: number) => {
  const items = [...e.currentTarget.querySelectorAll('button')];
  const i = items.indexOf(document.activeElement as HTMLButtonElement);
  const to =
    e.key === 'ArrowDown'
      ? i + 1
      : e.key === 'ArrowUp'
        ? i - 1
        : e.key === 'Home'
          ? 0
          : e.key === 'End'
            ? n - 1
            : null;
  if (to === null) return;
  e.preventDefault();
  items[(to + n) % n]?.focus();
};

// The Details tab: a key and value list, the tags, and the Contents outline of the note.
export const MemoryDetails = ({ path, note, active, onHeading }: Props) => {
  if (!note) return <p className="muted demo-pad">Pick a note to see its details.</p>;
  const outline = outlineOf(note.body);
  return (
    <div className="demo-pad mdet">
      <dl>
        <dt>Memory</dt>
        <dd>demo</dd>
        <dt>Path</dt>
        <dd className="mono">{path}</dd>
        <dt>Size</dt>
        <dd>{note.size}</dd>
        <dt>Updated</dt>
        <dd>{note.updated}</dd>
        <dt>Tags</dt>
        <dd className="tags">
          {note.tags.length
            ? note.tags.map((t) => (
                <Chip key={t} size="sm" variant="secondary">
                  {t}
                </Chip>
              ))
            : 'none'}
        </dd>
      </dl>
      <hr />
      <div className="dlabel">Contents</div>
      {/* One Tab stop: Up and Down move through the outline (roving focus). */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <nav className="toc" aria-label="Contents" onKeyDown={(e) => tocKey(e, outline.length)}>
        {outline.map((h, i) => (
          <button
            key={`${i}-${h.text}`}
            className={h.level === 3 ? 'lv3' : undefined}
            aria-current={i === active ? 'location' : undefined}
            tabIndex={i === active ? 0 : -1}
            onClick={() => onHeading(i)}
          >
            {h.text}
          </button>
        ))}
      </nav>
    </div>
  );
};
