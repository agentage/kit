import type { ActionItem } from '@agentage/app';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
} from '@agentage/components/dropdown-menu';
import { IconButton } from '@agentage/components/icon-button';
import { Ellipsis } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { runAction } from '@agentage/shell-core';
import { Tip } from './left-rows.js';

const I = { className: 'i', 'aria-hidden': true } as const;
// One icon button and the gap after it, in px (--ib, --ib-gap).
const SIZE = 28;
const GAP = 4;

// How many pinned buttons fit in `room` px; when some do not, the "..." button takes one place.
export const fitCount = (room: number, pinned: number, more: boolean): number => {
  const need = (n: number) => n * (SIZE + GAP) + (more ? SIZE : -GAP);
  if (need(pinned) <= room) return pinned;
  return Math.max(0, Math.floor((room - SIZE) / (SIZE + GAP)));
};

// The lead's full width: the lead shrinks only after the pinned buttons moved into "...".
const leadWidth = (head: HTMLElement) => {
  head.classList.add('measure');
  const w = head.querySelector<HTMLElement>('.lead')?.offsetWidth ?? 0;
  head.classList.remove('measure');
  return w;
};

// The room the header leaves for the group, with the lead at its full width.
const roomOf = (head: HTMLElement) => {
  const kids = [...head.children] as HTMLElement[];
  const group = head.querySelector<HTMLElement>('.agrp');
  const lgrp = head.querySelector<HTMLElement>('.lgrp');
  const lead = leadWidth(head);
  const used = (el: HTMLElement) => (el.classList.contains('lead') ? lead : el.offsetWidth);
  const left = lgrp ? [...lgrp.children].reduce((n, el) => n + used(el as HTMLElement) + 8, 0) : 0;
  const rest = kids.filter((el) => el !== group && el !== lgrp && el.offsetWidth > 0);
  return head.clientWidth - left - rest.reduce((n, el) => n + el.offsetWidth + 8, 0);
};

// Re-measures on a resize of the header and on a change of the lead or the title.
// It reads the header from the group's own node: the header's ref is not set yet in a child's effect.
const useRoom = (group: RefObject<HTMLElement | null>, shown: boolean) => {
  const [room, setRoom] = useState(Infinity);
  useLayoutEffect(() => {
    const el = group.current?.closest<HTMLElement>('.chead');
    // No layout (a test DOM): every pinned item shows.
    if (!el || typeof ResizeObserver === 'undefined') return;
    const measure = () => setRoom(el.clientWidth ? roomOf(el) : Infinity);
    const watch = new ResizeObserver(measure);
    watch.observe(el);
    el.querySelectorAll('.lgrp > *').forEach((k) => watch.observe(k));
    const mo = new MutationObserver(measure);
    mo.observe(el.querySelector('.lgrp') ?? el, { childList: true, subtree: true });
    measure();
    return () => (watch.disconnect(), mo.disconnect());
  }, [group, shown]);
  return room;
};

const MenuEntry = ({ items, i }: { items: ActionItem[]; i: number }) => {
  const it = items[i]!;
  const run = () => runAction(items[i]);
  if (it.pressed === undefined)
    return (
      <DropdownMenuItem disabled={it.disabled} onClick={run}>
        {it.icon}
        <span className="lbl">{it.label}</span>
      </DropdownMenuItem>
    );
  return (
    <DropdownMenuCheckboxItem
      checked={it.pressed}
      disabled={it.disabled}
      icon={it.icon}
      onCheckedChange={run}
    >
      {it.label}
    </DropdownMenuCheckboxItem>
  );
};

// The page commands of the open app: pinned items as icon buttons, the rest and the overflow in "...".
export const ActionsBar = ({ items, title }: { items: ActionItem[]; title: string }) => {
  const group = useRef<HTMLDivElement>(null);
  const room = useRoom(group, items.length > 0);
  const pinned = items.flatMap((it, i) => (it.pinned && it.icon ? [i] : []));
  const rest = items.length > pinned.length;
  const fit = fitCount(room, pinned.length, rest);
  const shown = new Set(pinned.slice(0, fit));
  const menu = items.flatMap((_, i) => (shown.has(i) ? [] : [i]));
  if (!items.length) return null;
  return (
    <div className="agrp" data-api="setActions" ref={group}>
      {[...shown].map((i) => (
        <Tip
          key={items[i]!.label}
          label={items[i]!.label}
          icon={items[i]!.icon}
          pressed={items[i]!.pressed}
          disabled={items[i]!.disabled}
          href={items[i]!.href}
          onClick={() => runAction(items[i])}
        />
      ))}
      {menu.length > 0 && (
        <DropdownMenu
          align="end"
          trigger={
            // The menu's trigger slot adds the open handler.
            <IconButton
              className="ib"
              label={`${title}, more`}
              icon={<Ellipsis {...I} />}
              tooltip={false}
              onClick={() => undefined}
            />
          }
        >
          {menu.map((i) => (
            <MenuEntry key={items[i]!.label} items={items} i={i} />
          ))}
        </DropdownMenu>
      )}
    </div>
  );
};
