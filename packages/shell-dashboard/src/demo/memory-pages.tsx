import { FileText, Folder } from 'lucide-react';
import { useLayoutEffect, useRef, type MouseEvent } from 'react';
import { childrenOf, countIn, NOTES } from './memory-notes.js';

const name = (p: string) => p.split('/').at(-1)!;

interface Nav {
  base: string;
  onOpen: (path: string) => void;
}

// A link that the shell router follows; a plain click stays in the page.
export const PageLink = ({
  path,
  base,
  onOpen,
  className,
  children,
}: Nav & {
  path: string;
  className?: string;
  children: React.ReactNode;
}) => {
  const click = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    onOpen(path);
  };
  return (
    <a href={path ? `${base}/${path}` : base} className={className} onClick={click}>
      {children}
    </a>
  );
};

// The crumbs: the memory, then each folder; all links but the last, which is the current page.
export const Crumbs = ({ path, ...nav }: Nav & { path: string }) => {
  const parts = path ? path.split('/') : [];
  const items = [
    { label: 'demo', to: '' },
    ...parts.map((p, i) => ({ label: p, to: parts.slice(0, i + 1).join('/') })),
  ];
  return (
    <nav className="crumbs" aria-label="Breadcrumb">
      {items.map((c, i) => (
        <span key={c.to || 'root'} className="crumb">
          {i > 0 && (
            <span className="sep-c" aria-hidden="true">
              /
            </span>
          )}
          {i === items.length - 1 ? (
            <span aria-current="page">{c.label}</span>
          ) : (
            <PageLink path={c.to} {...nav} className="clink">
              {c.label}
            </PageLink>
          )}
        </span>
      ))}
    </nav>
  );
};

// A folder: its folders, then its notes, as rows.
export const FolderPage = ({ folder, ...nav }: Nav & { folder: string }) => {
  const { folders, files } = childrenOf(folder);
  return (
    <div className="demo-page">
      <ul className="flist" aria-label={`Contents of ${folder}`}>
        {folders.map((f) => (
          <li key={f}>
            <PageLink path={f} {...nav} className="row">
              <Folder className="i" aria-hidden="true" />
              <span className="lbl">{name(f)}</span>
              <span className="meta">{countIn(f)} notes</span>
            </PageLink>
          </li>
        ))}
        {files.map((f) => (
          <li key={f}>
            <PageLink path={f} {...nav} className="row">
              <FileText className="i" aria-hidden="true" />
              <span className="lbl">{name(f)}</span>
              <span className="meta">{NOTES[f]!.updated}</span>
            </PageLink>
          </li>
        ))}
      </ul>
    </div>
  );
};

type GNode = {
  path: string;
  x: number;
  y: number;
  px: number;
  py: number;
  dir: boolean;
  a: number;
};

const W = 560;
const H = 440;

// Folders and root notes on a ring around the memory; a folder's notes fan out beyond it.
const layout = (): GNode[] => {
  const top = childrenOf('');
  const hubs = [...top.folders, ...top.files];
  return hubs.flatMap((p, i) => {
    const a = (i / hubs.length) * 2 * Math.PI - Math.PI / 2;
    const x = W / 2 + Math.cos(a) * 150;
    const y = H / 2 + Math.sin(a) * 130;
    const dir = !NOTES[p];
    const kids = dir ? Object.keys(NOTES).filter((n) => n.startsWith(`${p}/`)) : [];
    return [
      { path: p, x, y, px: W / 2, py: H / 2, dir, a },
      ...kids.map((k, j) => {
        const b = a + (j - (kids.length - 1) / 2) * 0.7;
        return {
          path: k,
          x: x + Math.cos(b) * 62,
          y: y + Math.sin(b) * 54,
          px: x,
          py: y,
          dir: false,
          a: b,
        };
      }),
    ];
  });
};

// Labels point away from the middle, so neighbours do not overlap.
const label = (n: GNode): { x: number; y: number; anchor: 'start' | 'end' | 'middle' } => {
  const c = Math.cos(n.a);
  if (c > 0.3) return { x: n.x + 9, y: n.y + 4, anchor: 'start' };
  if (c < -0.3) return { x: n.x - 9, y: n.y + 4, anchor: 'end' };
  return { x: n.x, y: n.y + (Math.sin(n.a) < 0 ? -10 : 18), anchor: 'middle' };
};

// A small static graph of the demo memory: each node opens its folder or note.
export const GraphPage = (nav: Nav) => {
  const nodes = layout();
  const box = useRef<HTMLDivElement>(null);
  // A narrow center panel scrolls the graph: start with the memory in the middle.
  useLayoutEffect(() => {
    const el = box.current;
    if (el) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
  }, []);
  return (
    <div className="demo-page" ref={box}>
      <svg
        className="graph"
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        role="group"
        aria-label="Graph of the demo memory"
      >
        {nodes.map((n) => (
          <line key={`l-${n.path}`} x1={n.px} y1={n.py} x2={n.x} y2={n.y} />
        ))}
        <circle className="hub" cx={W / 2} cy={H / 2} r={9} />
        <text x={W / 2} y={H / 2 + 26} textAnchor="middle">
          demo
        </text>
        {nodes.map((n) => {
          const l = label(n);
          return (
            <PageLink key={n.path} path={n.path} {...nav} className="gnode">
              <circle className="hit" cx={n.x} cy={n.y} r={12} />
              <circle cx={n.x} cy={n.y} r={n.dir ? 6 : 4} className={n.dir ? 'dir' : undefined} />
              <text x={l.x} y={l.y} textAnchor={l.anchor}>
                {name(n.path)}
              </text>
            </PageLink>
          );
        })}
      </svg>
    </div>
  );
};
