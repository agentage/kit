import {
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  FileText,
  Folder,
  FolderOpen,
} from 'lucide-react';

const FOLDERS = [
  { name: 'Home', count: 12 },
  { name: 'Travel', count: 8 },
  { name: 'Work', count: 4, open: true },
];
const NOTES = ['Decisions', 'Release steps', 'Team', 'Writing style'];
const OPEN_NOTE = 'Release steps';
const STEPS = ['Run the full check', 'Write the change note', 'Watch the site for ten minutes'];

const FolderRow = ({ name, count, open }: (typeof FOLDERS)[number]) => (
  <div className="mp-row">
    {open ? <ChevronDown className="i sm" /> : <ChevronRight className="i sm" />}
    {open ? <FolderOpen className="i" /> : <Folder className="i" />}
    <span>{name}</span>
    <span className="mp-count">{count}</span>
  </div>
);

const NoteRow = ({ name, nested }: { name: string; nested?: boolean }) => (
  <div className="mp-row note" data-nested={nested} data-open={name === OPEN_NOTE || undefined}>
    <FileText className="i" />
    <span>{name}</span>
  </div>
);

const Tree = () => (
  <div className="mp-tree">
    {FOLDERS.map((f) => (
      <FolderRow key={f.name} {...f} />
    ))}
    {NOTES.map((n) => (
      <NoteRow key={n} name={n} nested />
    ))}
    <NoteRow name="About me" />
  </div>
);

const Note = () => (
  <div className="mp-note">
    <div className="mp-title">{OPEN_NOTE}</div>
    <div>Every release goes out from the main branch.</div>
    {STEPS.map((s) => (
      <div key={s} className="mp-step">
        <Check className="i" />
        <span>{s}</span>
      </div>
    ))}
    <div>If a check fails, stop and write down why.</div>
    <div className="mp-sub">Linked notes</div>
    <div className="mp-links">
      <span>Decisions</span>
      <span>Writing style</span>
    </div>
  </div>
);

// A drawing of the Memory app beside the sign-in column: example text only, no control in it.
export const MemoryPicture = () => (
  <section className="so-picture" aria-label="Memory">
    <h2>
      One memory. Every AI.
      <br />
      Owned by you.
    </h2>
    <div className="mp" aria-hidden="true">
      <div className="mp-head">
        <Brain className="i md" />
        <b>Memory</b>
        <span>/</span>
        <span>Work</span>
        <span>/</span>
        <span className="mp-here">{OPEN_NOTE}</span>
      </div>
      <div className="mp-body">
        <Tree />
        <Note />
      </div>
    </div>
  </section>
);
