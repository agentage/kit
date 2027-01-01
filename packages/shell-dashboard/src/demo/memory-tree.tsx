import { IconButton } from '@agentage/components/icon-button';
import { ChevronRight, ChevronsUpDown, FileText, Folder, Search } from 'lucide-react';
import { useRef, useState, type KeyboardEvent } from 'react';
import { childrenOf, countIn, NOTES } from './memory-notes.js';

interface Props {
  current: string;
  onOpen: (path: string) => void;
}

interface Node {
  path: string;
  dir: boolean;
  level: number;
  parent: string;
}

const name = (p: string) => p.split('/').at(-1)!;

// The visible rows in order: folders first, then files; a filter shows matching files only.
const visible = (open: Set<string>, filter: string, folder = '', level = 1): Node[] => {
  const { folders, files } = childrenOf(folder);
  if (filter)
    return Object.keys(NOTES)
      .filter((f) => name(f).toLowerCase().includes(filter.toLowerCase()))
      .map((f) => ({ path: f, dir: false, level: 1, parent: '' }));
  return [
    ...folders.flatMap((f) => [
      { path: f, dir: true, level, parent: folder },
      ...(open.has(f) ? visible(open, filter, f, level + 1) : []),
    ]),
    ...files.map((f) => ({ path: f, dir: false, level, parent: folder })),
  ];
};

// The memory file tree (WAI tree view): one Tab stop, arrows, Home, End, Enter opens or toggles.
export const MemoryTree = (p: Props) => {
  const [filter, setFilter] = useState('');
  const [open, setOpen] = useState(() => new Set(['work', 'work/tasks']));
  const [focus, setFocus] = useState(p.current);
  const box = useRef<HTMLDivElement>(null);
  const rows = visible(open, filter);
  const at = Math.max(
    0,
    rows.findIndex((r) => r.path === focus)
  );
  const toggle = (f: string, to?: boolean) =>
    setOpen((s) => {
      const n = new Set(s);
      if (to ?? !n.has(f)) n.add(f);
      else n.delete(f);
      return n;
    });
  const move = (path: string | undefined) => {
    if (!path) return;
    setFocus(path);
    requestAnimationFrame(() =>
      box.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(path)}"]`)?.focus()
    );
  };
  const activate = (n: Node) => (n.dir ? toggle(n.path) : p.onOpen(n.path));
  const onKey = (e: KeyboardEvent) => {
    const n = rows[at];
    if (!n) return;
    const isOpen = n.dir && open.has(n.path);
    if (e.key === 'ArrowDown') move(rows[at + 1]?.path);
    else if (e.key === 'ArrowUp') move(rows[at - 1]?.path);
    else if (e.key === 'Home') move(rows[0]?.path);
    else if (e.key === 'End') move(rows.at(-1)?.path);
    else if (e.key === 'ArrowRight' && n.dir)
      isOpen ? move(rows[at + 1]?.path) : toggle(n.path, true);
    else if (e.key === 'ArrowLeft') isOpen ? toggle(n.path, false) : move(n.parent || undefined);
    else if (e.key === 'Enter' || e.key === ' ') activate(n);
    else return;
    e.preventDefault();
  };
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
          <IconButton
            className="ib sm fend size-6 [&_svg]:size-3.5"
            size="sm"
            label="Collapse folders"
            icon={<ChevronsUpDown className="i sm" aria-hidden="true" />}
            tooltip={false}
            onClick={() => setOpen(new Set())}
          />
        </label>
      </div>
      <div
        className="tlist"
        role="tree"
        aria-label="Files"
        tabIndex={-1}
        ref={box}
        onKeyDown={onKey}
      >
        {rows.map((n, i) => (
          // Keys are handled once on the tree (roving focus), clicks on each item.
          // eslint-disable-next-line jsx-a11y/click-events-have-key-events
          <div
            key={n.path}
            role="treeitem"
            data-path={n.path}
            className={n.dir ? 'row trow' : 'row trow file'}
            style={{ paddingLeft: `calc(var(--row-px) + ${(n.level - 1) * 14}px)` }}
            aria-level={n.level}
            aria-expanded={n.dir ? open.has(n.path) : undefined}
            aria-selected={n.dir ? undefined : n.path === p.current}
            aria-current={!n.dir && n.path === p.current ? 'page' : undefined}
            tabIndex={i === at ? 0 : -1}
            onFocus={() => setFocus(n.path)}
            onClick={() => activate(n)}
          >
            {n.dir ? (
              <ChevronRight className="i sm chev" aria-hidden="true" />
            ) : (
              <span className="chev-sp" />
            )}
            {n.dir ? (
              <Folder className="i" aria-hidden="true" />
            ) : (
              <FileText className="i" aria-hidden="true" />
            )}
            <span className="lbl">{name(n.path)}</span>
            {n.dir && <span className="meta">{countIn(n.path)}</span>}
          </div>
        ))}
      </div>
    </div>
  );
};
