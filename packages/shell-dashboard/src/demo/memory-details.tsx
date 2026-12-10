import { Chip } from '@agentage/components/chip';
import { outlineOf, type Note } from './memory-notes.js';

interface Props {
  path: string;
  note: Note | undefined;
  active: number;
  onHeading: (i: number) => void;
}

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
                <Chip key={t} size="sm" variant="outline">
                  {t}
                </Chip>
              ))
            : 'none'}
        </dd>
      </dl>
      <hr />
      <div className="muted small">Contents</div>
      <nav className="toc" aria-label="Contents">
        {outline.map((h, i) => (
          <button
            key={`${i}-${h.text}`}
            className={h.level === 3 ? 'lv3' : undefined}
            aria-current={i === active ? 'location' : undefined}
            onClick={() => onHeading(i)}
          >
            {h.text}
          </button>
        ))}
      </nav>
    </div>
  );
};
