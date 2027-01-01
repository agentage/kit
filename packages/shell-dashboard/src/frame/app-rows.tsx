import { DropdownMenu, DropdownMenuItem } from '@agentage/components/dropdown-menu';
import { IconButton } from '@agentage/components/icon-button';
import { ChevronRight, Ellipsis, GripVertical, Link } from 'lucide-react';
import { useState, type KeyboardEvent, type PointerEvent } from 'react';
import { readStore, writeStore } from '../lib/storage.js';
import type { NavRow } from './frame.types.js';
import type { Go } from './left-rows.js';
import { GroupItem, ItemRow } from './item-rows.js';

const I = { className: 'i', 'aria-hidden': true } as const;
const KEY = 'ag.apps.open';
const STATE_LABEL = { running: 'Running', failed: 'Failed', stopped: 'Stopped' } as const;

const readOpen = (): Record<string, boolean> => {
  try {
    const v = JSON.parse(readStore(KEY) ?? '{}') as unknown;
    return v && typeof v === 'object' ? (v as Record<string, boolean>) : {};
  } catch {
    return {};
  }
};

type Keyed = { id: string; current?: boolean };

// Which app rows (and their groups, keyed `app/group`) show their items: the current one by default, then the user's choice, kept.
export const useAppsOpen = () => {
  const [open, setOpen] = useState(readOpen);
  const isOpen = (row: Keyed) => open[row.id] ?? !!row.current;
  const set = (row: Keyed, on: boolean) => {
    const next = { ...open, [row.id]: on };
    setOpen(next);
    writeStore(KEY, JSON.stringify(next));
  };
  return { isOpen, set };
};

const Status = ({ row }: { row: NavRow }) =>
  row.state ? (
    <span className={`sdot ${row.state}`} role="img" aria-label={STATE_LABEL[row.state]} />
  ) : null;

const Actions = ({ row }: { row: NavRow }) => (
  <DropdownMenu
    align="end"
    trigger={
      <IconButton
        className="ib sm size-6"
        label={`${row.title} actions`}
        icon={<Ellipsis {...I} />}
        tooltip={false}
        onClick={() => undefined}
      />
    }
  >
    <DropdownMenuItem
      onClick={() => void navigator.clipboard?.writeText(location.origin + row.href)}
    >
      <Link {...I} />
      Copy link
    </DropdownMenuItem>
  </DropdownMenu>
);

interface Props {
  row: NavRow;
  go: Go;
  open: boolean;
  onOpen: (on: boolean) => void;
  // The group rows keep their own state under `app/group`; absent, a group is open.
  groups?: ReturnType<typeof useAppsOpen>;
  // The reorder props of useDragReorder; absent, the row has no grip (pinned rows).
  drag?: DragProps;
}

export interface DragProps {
  'data-drag-id': string;
  'data-dragging'?: boolean;
  onPointerDown: (e: PointerEvent<HTMLElement>) => void;
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
}

// Only Alt with Up or Down moves a row: Alt with Left or Right stays Back and Forward.
const upDown = (drag: DragProps) => ({
  ...drag,
  onKeyDown: (e: KeyboardEvent<HTMLElement>) =>
    (e.key === 'ArrowUp' || e.key === 'ArrowDown') && drag.onKeyDown(e),
});

const Grip = ({ title }: { title: string }) => (
  <button
    type="button"
    className="grip"
    aria-label={`Move ${title}`}
    aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
    data-card-activator
  >
    <GripVertical {...I} />
  </button>
);

// One app row and the items it declares; ArrowRight and ArrowLeft open and close them, as a tree.
export const AppRow = ({ row, go, open, onOpen, groups, drag }: Props) => {
  const items = row.items ?? [];
  const leaves = items.flatMap((i) => i.group ?? [i]);
  const onKey = (e: KeyboardEvent) => {
    if (!items.length || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
    e.preventDefault();
    onOpen(e.key === 'ArrowRight');
  };
  return (
    <>
      <div
        className="lrow"
        data-state={row.state}
        data-items={items.length ? '' : undefined}
        {...(drag && upDown(drag))}
      >
        {drag && <Grip title={row.title} />}
        <a
          className="row"
          href={row.href}
          title={row.title}
          aria-current={row.current && !leaves.some((i) => i.current) ? 'page' : undefined}
          aria-expanded={items.length ? open : undefined}
          onClick={(e) => go(e, row.href)}
          onKeyDown={onKey}
          draggable={drag ? false : undefined}
          data-card-activator={drag ? '' : undefined}
        >
          {row.icon}
          <span className="lbl">{row.title}</span>
        </a>
        {items.length > 0 && (
          <IconButton
            className="ib sm achev size-6 aria-expanded:bg-transparent hover:aria-expanded:bg-accent [&_svg]:size-3.5"
            label={`${open ? 'Hide' : 'Show'} ${row.title} items`}
            icon={<ChevronRight className="i chev" aria-hidden="true" />}
            tooltip={false}
            aria-expanded={open}
            tabIndex={-1}
            onClick={() => onOpen(!open)}
          />
        )}
        <span className="rslot">
          <span className="rstat">
            <Status row={row} />
          </span>
          <span className="racts">
            <Actions row={row} />
          </span>
        </span>
      </div>
      {open &&
        items.map((it, index) =>
          it.group ? (
            <GroupItem
              key={`g${index}`}
              app={row.id}
              index={index}
              item={it}
              go={go}
              state={groups}
            />
          ) : (
            <ItemRow key={it.href} item={it} go={go} />
          )
        )}
    </>
  );
};
