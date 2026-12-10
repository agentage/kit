import { DropdownMenu, DropdownMenuItem } from '@agentage/components/dropdown-menu';
import type { RegionName } from '@agentage/app';
import { CircleHelp, Ellipsis, Link, PanelLeft, PanelRight, Pencil, Share2 } from 'lucide-react';
import type { RefObject } from 'react';
import type { PageItem } from './frame.types.js';
import { Tip } from './left-rows.js';
import { TitleMenu } from './title-menu.js';

const I = { className: 'i', 'aria-hidden': true } as const;

interface Props {
  title: string;
  pages: PageItem[];
  navHidden: boolean;
  rightOpen: boolean;
  group: RefObject<HTMLDivElement | null>;
  regionRef: (name: RegionName) => (el: HTMLElement | null) => void;
  onShowNav: () => void;
  onNavigate: (href: string) => void;
  onToggleRight: () => void;
  onHelp: () => void;
}

const copy = () => void navigator.clipboard?.writeText(location.href);

// The center header: show-nav, lead slot, title and its menu, the app's actions, then the shell tools.
export const CenterHeader = ({ group, ...p }: Props) => (
  <div className="chead phead" data-region="actions">
    <div className="lgrp" ref={group}>
      {p.navHidden && (
        <Tip
          label="Show sidebar"
          icon={<PanelLeft {...I} />}
          className="ib showbtn"
          onClick={p.onShowNav}
        />
      )}
      <div className="lead" data-region="lead" ref={p.regionRef('lead')} />
      <TitleMenu title={p.title} pages={p.pages} onNavigate={p.onNavigate} />
      <DropdownMenu
        align="start"
        trigger={
          <button className="ib" aria-label={`${p.title}, more`} title="More">
            <Ellipsis {...I} />
          </button>
        }
      >
        <DropdownMenuItem onClick={() => undefined}>
          <Pencil {...I} />
          Rename
        </DropdownMenuItem>
        <DropdownMenuItem onClick={copy}>
          <Link {...I} />
          Copy link
        </DropdownMenuItem>
      </DropdownMenu>
    </div>
    <div className="tools">
      <div className="agrp" ref={p.regionRef('actions')} />
      <span className="vdiv" aria-hidden="true" />
      <Tip label="Share" icon={<Share2 {...I} />} onClick={copy} />
      <Tip label="Help" icon={<CircleHelp {...I} />} onClick={p.onHelp} />
      {!p.rightOpen && (
        <Tip label="Show side panel" icon={<PanelRight {...I} />} onClick={p.onToggleRight} />
      )}
    </div>
  </div>
);
