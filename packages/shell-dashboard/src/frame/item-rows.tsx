import { ChevronRight } from 'lucide-react';
import { useState, type KeyboardEvent } from 'react';
import type { useAppsOpen } from './app-rows.js';
import type { NavRow } from './frame.types.js';
import type { Go } from './left-rows.js';

type Item = NonNullable<NavRow['items']>[number];

// A group of the manifest nav: a row with a chevron and its pages one level in (depth 2).
export const GroupItem = ({
  app,
  index,
  item,
  go,
  state,
}: {
  app: string;
  index: number;
  item: Item;
  go: Go;
  state?: ReturnType<typeof useAppsOpen>;
}) => {
  const key = { id: `${app}/${index}`, current: item.group?.some((i) => i.current) };
  const [local, setLocal] = useState(true);
  const open = state ? state.isOpen(key) : local;
  const set = (on: boolean) => (state ? state.set(key, on) : setLocal(on));
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    set(e.key === 'ArrowRight');
  };
  return (
    <>
      <div className="lrow">
        <button
          className="row"
          data-depth="1"
          aria-expanded={open}
          onClick={() => set(!open)}
          onKeyDown={onKey}
        >
          <span className="lbl">{item.title}</span>
          <ChevronRight className="i chev" aria-hidden="true" />
        </button>
      </div>
      {open && item.group?.map((it) => <ItemRow key={it.href} item={it} go={go} depth={2} />)}
    </>
  );
};

export const ItemRow = ({ item, go, depth = 1 }: { item: Item; go: Go; depth?: number }) => (
  <div className="lrow">
    <a
      className="row"
      href={item.href}
      title={item.title}
      data-depth={depth}
      aria-current={item.current ? 'page' : undefined}
      onClick={(e) => go(e, item.href)}
    >
      {item.icon}
      <span className="lbl">{item.title}</span>
    </a>
  </div>
);
