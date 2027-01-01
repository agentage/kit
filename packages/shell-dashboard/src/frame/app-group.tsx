import { DropdownMenu, DropdownMenuItem } from '@agentage/components/dropdown-menu';
import { IconButton } from '@agentage/components/icon-button';
import { announce } from '@agentage/components/use-announce';
import { useDragReorder, type DragMove } from '@agentage/components/use-drag-reorder';
import { movedIds } from '@agentage/shell-core';
import { Ellipsis, RotateCcw } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { DragProps } from './app-rows.js';
import { focusSoon } from './focus.js';
import type { AppOrder, NavRow } from './frame.types.js';
import { GroupHead } from './left-rows.js';

const I = { className: 'i', 'aria-hidden': true } as const;

interface Props {
  rows: NavRow[];
  order?: AppOrder;
  appRow: (row: NavRow, drag?: DragProps) => ReactNode;
}

const useReorder = (rows: NavRow[], order?: AppOrder) => {
  const root = useRef<HTMLDivElement>(null);
  const scroll = useRef<HTMLElement | null>(null);
  useEffect(() => void (scroll.current = root.current?.closest<HTMLElement>('.mid') ?? null), []);
  const ids = rows.map((r) => r.id);
  const title = (id: string) => rows.find((r) => r.id === id)?.title ?? id;
  const drag = useDragReorder({
    rootRef: root,
    scrollRef: scroll,
    layout: () => [{ key: 'apps', ids }],
    ...(order && { onMove: (m: DragMove) => order.set(movedIds(ids, m.id, m.toIndex)) }),
    describe: (m, total) => `${title(m.id)} moved to position ${m.toIndex + 1} of ${total}`,
  });
  return { root, drag };
};

const Options = ({ onReset }: { onReset: () => void }) => (
  <DropdownMenu
    align="end"
    trigger={
      <IconButton
        className="ib sm size-6"
        label="Apps options"
        icon={<Ellipsis {...I} />}
        tooltip={false}
        onClick={() => undefined}
      />
    }
  >
    <DropdownMenuItem onClick={onReset}>
      <RotateCcw {...I} />
      Reset order
    </DropdownMenuItem>
  </DropdownMenu>
);

// The apps group: rows the user can drag, or move with Alt and Up or Down on a row or its grip.
export const AppGroup = ({ rows, order, appRow }: Props) => {
  const [open, setOpen] = useState(true);
  const { root, drag } = useReorder(rows, order);
  const reset = () => {
    order?.set([]);
    announce('App order reset');
    focusSoon('[data-shell-area="apps"] .gtitle');
  };
  return (
    <div className="lgroup" data-shell-area="apps" role="group" aria-label="Apps" ref={root}>
      <GroupHead title="Apps" open={open} onToggle={() => setOpen(!open)}>
        {order?.reordered && (
          <span className="gmore">
            <Options onReset={reset} />
          </span>
        )}
      </GroupHead>
      {open && !rows.length && <p className="gempty">Your apps show here.</p>}
      {open && rows.length > 0 && (
        <div className="lrows" data-drop-group="apps" data-drop-row="">
          {rows.map((r) => appRow(r, order && drag.itemProps(r.id)))}
        </div>
      )}
      {drag.target && <div className="dropline" style={drag.target.line} aria-hidden="true" />}
    </div>
  );
};
