import type { MenuEntry, RegionName } from '@agentage/app';
import { DropdownMenu, DropdownMenuItem } from '@agentage/components/dropdown-menu';
import {
  BookOpen,
  CircleHelp,
  Ellipsis,
  Keyboard,
  PanelLeft,
  PanelRight,
  Share2,
} from 'lucide-react';
import type { RefObject } from 'react';
import type { PageItem } from './frame.types.js';
import { Tip } from './left-rows.js';
import { Menu, MenuItem } from './menu.js';
import { TitleMenu } from './title-menu.js';
import { WindowBox } from './window-box.js';

const I = { className: 'i', 'aria-hidden': true } as const;
const DOCS = 'https://agentage.io/docs';

interface Props {
  title: string;
  pages: PageItem[];
  menu: MenuEntry[];
  navHidden: boolean;
  rightOpen: boolean;
  group: RefObject<HTMLDivElement | null>;
  regionRef: (name: RegionName) => (el: HTMLElement | null) => void;
  onShowNav: () => void;
  onNavigate: (href: string) => void;
  onToggleRight: () => void;
  onShortcuts: () => void;
}

const copy = () => void navigator.clipboard?.writeText(location.href);

// The center header: show-nav, lead, title, the app's "..." menu; then actions, tools, the window buttons.
export const CenterHeader = ({ group, ...p }: Props) => (
  <div className="chead phead">
    <div className="lgrp" ref={group}>
      {p.navHidden && (
        <div className="navshow" data-shell-area="show nav">
          <Tip label="Show sidebar" icon={<PanelLeft {...I} />} onClick={p.onShowNav} />
        </div>
      )}
      <div className="lead" data-region="lead" ref={p.regionRef('lead')} />
      <TitleMenu title={p.title} pages={p.pages} onNavigate={p.onNavigate} />
      {p.menu.length > 0 && (
        <div className="tmore" data-api="setMenu">
          <DropdownMenu
            align="start"
            trigger={
              <button className="ib" aria-label={`${p.title}, more`}>
                <Ellipsis {...I} />
              </button>
            }
          >
            {p.menu.map((m) => (
              <DropdownMenuItem key={m.label} disabled={m.disabled} onClick={m.onSelect}>
                {m.icon}
                <span className="lbl">{m.label}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenu>
        </div>
      )}
    </div>
    <div className="agrp" data-region="actions" ref={p.regionRef('actions')} />
    <div className="tools" data-shell-area="tools">
      <span className="vdiv" aria-hidden="true" />
      <Tip label="Share" icon={<Share2 {...I} />} onClick={copy} />
      <Menu
        label="Help"
        trigger={(t) => (
          <button className="ib" aria-label="Help" {...t}>
            <CircleHelp {...I} />
          </button>
        )}
      >
        <MenuItem icon={<Keyboard {...I} />} label="Keyboard shortcuts" onClick={p.onShortcuts} />
        <MenuItem
          icon={<BookOpen {...I} />}
          label="Documentation"
          hint={<span className="sr-only">, opens in a new window</span>}
          onClick={() => void window.open(DOCS, '_blank', 'noopener')}
        />
      </Menu>
      {!p.rightOpen && (
        <Tip label="Show side panel" icon={<PanelRight {...I} />} onClick={p.onToggleRight} />
      )}
    </div>
    <WindowBox />
  </div>
);
