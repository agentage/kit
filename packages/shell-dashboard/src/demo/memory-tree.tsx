import { ChevronRight, ChevronsUpDown, FileText, Folder, Search } from 'lucide-react';
import { useState } from 'react';
import { childrenOf, countIn } from './memory-notes.js';

interface Props {
  current: string;
  onOpen: (path: string) => void;
}

const name = (p: string) => p.split('/').at(-1)!;

const Level = ({
  folder,
  depth,
  open,
  toggle,
  filter,
  ...p
}: Props & {
  folder: string;
  depth: number;
  open: Set<string>;
  toggle: (f: string) => void;
  filter: string;
}) => {
  const { folders, files } = childrenOf(folder);
  const pad = { paddingLeft: `calc(var(--row-px) + ${depth * 14}px)` };
  return (
    <>
      {!filter &&
        folders.map((f) => (
          <div key={f}>
            <button
              className="row trow"
              style={pad}
              aria-expanded={open.has(f)}
              onClick={() => toggle(f)}
            >
              <ChevronRight className="i chev" aria-hidden="true" />
              <Folder className="i" aria-hidden="true" />
              <span className="lbl">{name(f)}</span>
              <span className="meta">{countIn(f)}</span>
            </button>
            {open.has(f) && (
              <Level
                {...p}
                folder={f}
                depth={depth + 1}
                open={open}
                toggle={toggle}
                filter={filter}
              />
            )}
          </div>
        ))}
      {files
        .filter((f) => f.toLowerCase().includes(filter.toLowerCase()))
        .map((f) => (
          <button
            key={f}
            className="row trow file"
            style={pad}
            aria-current={f === p.current ? 'page' : undefined}
            onClick={() => p.onOpen(f)}
          >
            <span className="chev-sp" />
            <FileText className="i" aria-hidden="true" />
            <span className="lbl">{name(f)}</span>
          </button>
        ))}
    </>
  );
};

// The memory file tree in the shell's side pane, as the memory app shows it today.
export const MemoryTree = (p: Props) => {
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState(() => new Set(['work', 'work/tasks']));
  const toggle = (f: string) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(f)) n.delete(f);
      else n.add(f);
      return n;
    });
  return (
    <div className="mtree">
      <div className="mfilter">
        <label className="field">
          <Search className="i" aria-hidden="true" />
          <input
            placeholder="Filter files"
            aria-label="Filter files"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <button
            className="ib fend"
            aria-label="Collapse folders"
            title="Collapse folders"
            onClick={() => setOpen(new Set())}
          >
            <ChevronsUpDown className="i" aria-hidden="true" />
          </button>
        </label>
      </div>
      <div className="tlist" role="tree" aria-label="Files">
        <Level {...p} folder="" depth={0} open={open} toggle={toggle} filter={filter} />
      </div>
    </div>
  );
};
