import type { ActionItem, Notice, RegionName } from '@agentage/app';
import { IconButton } from '@agentage/components/icon-button';
import { Tooltip } from '@agentage/components/tooltip';
import {
  BookOpen,
  CircleHelp,
  Keyboard,
  PanelLeft,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRight,
  Share2,
} from 'lucide-react';
import type { RefObject } from 'react';
import { ActionsBar } from './actions-bar.js';
import type { PageItem } from './frame.types.js';
import { DOCS } from './links.js';
import { TIP_DELAY, Tip } from './left-rows.js';
import { Menu, MenuItem } from './menu.js';
import { shareLink } from './share-link.js';
import type { SidePaneState } from './side-pane.js';
import { TitleMenu } from './title-menu.js';
import { WindowBox } from './window-box.js';

const I = { className: 'i', 'aria-hidden': true } as const;

interface Props {
  title: string;
  pages: PageItem[];
  actions: ActionItem[];
  navHidden: boolean;
  rightOpen: boolean;
  side: SidePaneState;
  group: RefObject<HTMLDivElement | null>;
  regionRef: (name: RegionName) => (el: HTMLElement | null) => void;
  onShowNav: () => void;
  onNavigate: (href: string) => void;
  // Missing: the right panel is not offered (signed out).
  onToggleRight?: () => void;
  // The header has no lead (the shell's own welcome and sign-in pages: no app is open).
  bare?: boolean;
  onShortcuts: () => void;
  // The shell's toast, for the answer of Share.
  notify?: (notice: Notice) => void;
}

// The shell's toggle of the `side` pane; it shows only while the app fills the pane.
const SideToggle = ({ side }: { side: SidePaneState }) => (
  <div className="sidetog" data-shell-area="side pane">
    <Tooltip content={side.shown ? 'Hide side pane' : 'Show side pane'} delayMs={TIP_DELAY}>
      <IconButton
        className="ib"
        label={side.shown ? 'Hide side pane' : 'Show side pane'}
        icon={side.shown ? <PanelLeftClose {...I} /> : <PanelLeftOpen {...I} />}
        tooltip={false}
        aria-expanded={side.shown}
        aria-controls="sidepane"
        onClick={side.toggle}
      />
    </Tooltip>
  </div>
);

export const Help = ({ onShortcuts }: { onShortcuts: () => void }) => (
  <Menu
    label="Help"
    trigger={(t) => (
      <IconButton className="ib" label="Help" icon={<CircleHelp {...I} />} tooltip={false} {...t} />
    )}
  >
    <MenuItem icon={<Keyboard {...I} />} label="Keyboard shortcuts" onClick={onShortcuts} />
    <MenuItem
      icon={<BookOpen {...I} />}
      label="Documentation"
      hint={<span className="sr-only">, opens in a new window</span>}
      onClick={() => void window.open(DOCS, '_blank', 'noopener')}
    />
  </Menu>
);

// The center header: show-nav, the side pane toggle, lead, title; then the page commands, tools, window.
export const CenterHeader = ({ group, ...p }: Props) => (
  <div className="chead phead" data-bare={p.bare || undefined}>
    <div className="lgrp" ref={group}>
      {p.navHidden && (
        <div className="navshow" data-shell-area="show nav">
          <Tip label="Show sidebar" icon={<PanelLeft {...I} />} onClick={p.onShowNav} />
        </div>
      )}
      <SideToggle side={p.side} />
      <div className="lead" data-region="lead" ref={p.regionRef('lead')} />
      <TitleMenu title={p.title} pages={p.pages} onNavigate={p.onNavigate} />
    </div>
    <ActionsBar items={p.actions} title={p.title} />
    <div className="tools" data-shell-area="tools">
      <span className="vdiv" aria-hidden="true" />
      <Tip label="Share" icon={<Share2 {...I} />} onClick={() => void shareLink(p.notify)} />
      <Help onShortcuts={p.onShortcuts} />
      {!p.rightOpen && p.onToggleRight && (
        <Tip label="Show right panel" icon={<PanelRight {...I} />} onClick={p.onToggleRight} />
      )}
    </div>
    <WindowBox />
  </div>
);
