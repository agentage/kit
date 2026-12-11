import { PanelTab, Region, useAppShell } from '@agentage/app';
import { Markdown } from '@agentage/components/markdown';
import { Copy, FileText, History, Info, PenLine, Star } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { MemoryDetails } from './memory-details.js';
import { MemoryRecent, useNavShown } from './memory-recent.js';
import { MemoryPopups } from './memory-popups.js';
import { MemoryTabs } from './memory-tabs.js';
import { FOLDERS, NOTES } from './memory-notes.js';
import { Crumbs, FolderPage, GraphPage } from './memory-pages.js';
import { MemoryTree } from './memory-tree.js';

const DEFAULT = 'markdown-showcase.md';
const nameOf = (path: string) => path.split('/').pop() ?? path;
const I = { className: 'i', 'aria-hidden': true } as const;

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
  // Library gap: markdown task checkboxes have no label; name each by its item text.
  useEffect(() => {
    for (const cb of box.current?.querySelectorAll<HTMLInputElement>('li > input[type=checkbox]') ??
      [])
      cb.setAttribute('aria-label', cb.parentElement?.textContent?.trim() ?? 'Task');
  }, [path]);
  const nav = { base: `/${shell.id}`, onOpen: (p: string) => shell.navigate(p) };
  const graph = shell.route.path === 'graph';
  const [starred, setStarred] = useState(false);
  const navShown = useNavShown();
  // The setters are safe on every render: the shell keeps equal values and the newest handlers.
  useEffect(() => {
    shell.setPages([
      { title: 'Files', path: '' },
      { title: 'Graph', path: 'graph' },
    ]);
    shell.setActions([
      {
        label: 'Details',
        icon: <Info {...I} />,
        pinned: true,
        onSelect: () => shell.openTab('details'),
      },
      {
        label: 'Star note',
        icon: <Star {...I} />,
        pinned: true,
        pressed: starred,
        onSelect: () => setStarred(!starred),
      },
      {
        label: 'Copy path',
        icon: <Copy {...I} />,
        pinned: true,
        onSelect: () => void navigator.clipboard?.writeText(path),
      },
      { label: 'Rename note', icon: <PenLine {...I} />, onSelect: () => shell.openPopup('rename') },
      { label: 'Note info', icon: <FileText {...I} />, onSelect: () => shell.openPopup('info') },
      {
        label: 'History',
        icon: <History {...I} />,
        onSelect: () => shell.openTab('history', { key: path, title: `History: ${nameOf(path)}` }),
      },
    ]);
  });
  return (
    <>
      <Region name="side">
        <MemoryTree current={path} onOpen={(p) => shell.navigate(p)} />
      </Region>
      <Region name="lead">
        <Crumbs path={graph ? 'graph' : path} {...nav} />
      </Region>
      <MemoryPopups path={path} note={note} />
      <MemoryTabs path={path} onOpen={(p) => shell.navigate(p)} />
      <PanelTab type="details">
        {() => <MemoryDetails path={path} note={note} active={active} onHeading={jump} />}
      </PanelTab>
      {navShown && (
        <Region name="nav">
          <MemoryRecent current={path} onOpen={(p) => shell.navigate(p)} />
        </Region>
      )}
      {graph ? (
        <GraphPage {...nav} />
      ) : note ? (
        <div className="demo-page" ref={box} key={path}>
          <div className="md-body">
            <Markdown>{note.body}</Markdown>
          </div>
        </div>
      ) : (
        <FolderPage folder={FOLDERS.includes(path) ? path : ''} {...nav} />
      )}
    </>
  );
};
