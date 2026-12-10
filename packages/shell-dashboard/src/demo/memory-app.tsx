import { Region, useAppShell } from '@agentage/app';
import { Markdown } from '@agentage/components/markdown';
import { Prose } from '@agentage/components/prose';
import { Ellipsis, Info, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { MemoryDetails } from './memory-details.js';
import { NOTES, RECENT } from './memory-notes.js';
import { MemoryTree } from './memory-tree.js';

const DEFAULT = 'markdown-showcase.md';
const I = { className: 'i', 'aria-hidden': true } as const;

const Crumbs = ({ path }: { path: string }) => {
  const parts = ['Memories', 'demo', ...path.split('/')];
  return (
    <nav className="crumbs mono" aria-label="Breadcrumb">
      {parts.map((p, i) => (
        <span key={`${i}-${p}`} aria-current={i === parts.length - 1 ? 'page' : undefined}>
          {i > 0 && <span className="sep-c">/</span>}
          {p}
        </span>
      ))}
    </nav>
  );
};

// The heading under the top of the scroll box is the current one of the outline.
const useActiveHeading = (box: React.RefObject<HTMLDivElement | null>, path: string) => {
  const [active, setActive] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onScroll = () => {
      const hs = [...el.querySelectorAll('h2, h3')];
      const top = el.getBoundingClientRect().top + 24;
      const i = hs.findLastIndex((h) => h.getBoundingClientRect().top <= top);
      setActive(Math.max(0, i));
    };
    el.addEventListener('scroll', onScroll);
    return () => el.removeEventListener('scroll', onScroll);
  }, [box, path]);
  const jump = (i: number) => {
    box.current?.querySelectorAll('h2, h3')[i]?.scrollIntoView({ block: 'start' });
    setActive(i);
  };
  return { active, jump };
};

// Memory in demo mode, as the memory app looks today: side tree, crumbs, a note, its details.
export const MemoryApp = () => {
  const shell = useAppShell();
  const path = shell.route.path || DEFAULT;
  const note = NOTES[path];
  const box = useRef<HTMLDivElement>(null);
  const { active, jump } = useActiveHeading(box, path);
  useEffect(() => {
    shell.setNavSection({ title: 'Recent', items: RECENT });
    shell.setPages([
      { title: 'Files', path: '' },
      { title: 'Graph', path: 'graph' },
    ]);
    return () => shell.setNavSection(null);
  }, [shell]);
  return (
    <>
      <Region name="side">
        <MemoryTree current={path} onOpen={(p) => shell.navigate(p)} />
      </Region>
      <Region name="lead">
        <Crumbs path={path} />
      </Region>
      <Region name="actions">
        <button className="ib" aria-label="Search notes" title="Search notes">
          <Search {...I} />
        </button>
        <button
          className="ib"
          aria-label="Details"
          title="Details"
          onClick={() => shell.openAside('details')}
        >
          <Info {...I} />
        </button>
        <button className="ib" aria-label="Note actions" title="More">
          <Ellipsis {...I} />
        </button>
      </Region>
      <Region name="aside">
        <MemoryDetails path={path} note={note} active={active} onHeading={jump} />
      </Region>
      <div className="demo-page" ref={box} key={path}>
        {note ? (
          <Prose size="md">
            <Markdown>{note.body}</Markdown>
          </Prose>
        ) : (
          <p className="muted">No note at {path}.</p>
        )}
      </div>
    </>
  );
};
