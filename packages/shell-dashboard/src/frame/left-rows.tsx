import { DropdownMenu, DropdownMenuItem } from '@agentage/components/dropdown-menu';
import { Tooltip } from '@agentage/components/tooltip';
import {
  ChevronRight,
  Ellipsis,
  Link,
  PanelRight,
  Plus,
  SquareArrowOutUpRight,
} from 'lucide-react';
import { useState, type MouseEvent, type ReactNode } from 'react';
import type { NavRow, NavSectionView } from './frame.types.js';

const I = { className: 'i', 'aria-hidden': true } as const;
// One tooltip delay for every icon button of the frame.
export const TIP_DELAY = 500;
export type Go = (e: MouseEvent<HTMLAnchorElement>, href: string) => void;

// A small icon button with a tooltip, for row and header actions.
export const Tip = ({
  label,
  icon,
  onClick,
  className = 'ib',
  pressed,
}: {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  className?: string;
  pressed?: boolean;
}) => (
  <Tooltip content={label} delayMs={TIP_DELAY}>
    <button className={className} aria-label={label} aria-pressed={pressed} onClick={onClick}>
      {icon}
    </button>
  </Tooltip>
);

export const GroupHead = ({
  title,
  open,
  onToggle,
  action,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  action?: ReactNode;
}) => (
  <div className="ghead">
    <button className="gtitle" aria-expanded={open} onClick={onToggle}>
      {title}
      <ChevronRight className="i chev" aria-hidden="true" />
    </button>
    {action && <span className="gact">{action}</span>}
  </div>
);

const Status = ({ row }: { row: NavRow }) =>
  row.state === 'failed' ? (
    <span className="sdot bad" role="img" aria-label="Failed" />
  ) : row.at ? (
    <span className="meta">{row.at}</span>
  ) : row.state === 'running' ? (
    <span className="sdot ok" role="img" aria-label="Running" />
  ) : null;

interface AppRowProps {
  row: NavRow;
  go: Go;
  onSide: (row: NavRow) => void;
  onNavigate: (href: string) => void;
}

// One app row; on hover the status slot swaps to the actions (same width: no shift).
export const AppRow = ({ row, go, onSide, onNavigate }: AppRowProps) => (
  <div className="lrow" data-state={row.state}>
    <a
      className="row"
      href={row.href}
      title={row.title}
      aria-current={row.current ? 'page' : undefined}
      onClick={(e) => go(e, row.href)}
    >
      {row.icon}
      <span className="lbl">{row.title}</span>
    </a>
    <span className="rslot">
      <span className="rstat">
        <Status row={row} />
      </span>
      <span className="racts">
        <DropdownMenu
          align="end"
          trigger={
            <button className="ib" aria-label={`${row.title} actions`} title="More">
              <Ellipsis {...I} />
            </button>
          }
        >
          <DropdownMenuItem onClick={() => onNavigate(row.href)}>
            <SquareArrowOutUpRight {...I} />
            Open
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => onSide(row)}>
            <PanelRight {...I} />
            Open in side panel
          </DropdownMenuItem>
          <DropdownMenuItem
            onClick={() => void navigator.clipboard?.writeText(location.origin + row.href)}
          >
            <Link {...I} />
            Copy link
          </DropdownMenuItem>
        </DropdownMenu>
        <Tip label="Open in side panel" icon={<PanelRight {...I} />} onClick={() => onSide(row)} />
      </span>
    </span>
  </div>
);

const SHOW = 8;

// The open app's nav section: tree rows with an indent and a hint, "Show more" past eight.
export const SectionGroup = ({ section, go }: { section: NavSectionView; go: Go }) => {
  const [open, setOpen] = useState(true);
  const [all, setAll] = useState(false);
  const items = all ? section.items : section.items.slice(0, SHOW);
  return (
    <div className="lgroup" role="group" aria-label={section.title}>
      <GroupHead title={section.title} open={open} onToggle={() => setOpen(!open)} />
      {open && (
        <>
          {items.map((it) => (
            <div className="lrow" key={it.href}>
              <a
                className="row"
                href={it.href}
                title={it.title}
                aria-current={it.current ? 'page' : undefined}
                style={{ paddingLeft: 10 + (it.depth ?? 0) * 14 }}
                onClick={(e) => go(e, it.href)}
              >
                {it.icon}
                <span className="lbl">{it.title}</span>
              </a>
              {it.meta && (
                <span className="rslot">
                  <span className="rstat">
                    <span className="meta">{it.meta}</span>
                  </span>
                </span>
              )}
            </div>
          ))}
          {section.items.length > SHOW && (
            <button className="row more" onClick={() => setAll(!all)}>
              {all ? 'Show less' : 'Show more'}
            </button>
          )}
        </>
      )}
    </div>
  );
};

export const addIcon = <Plus {...I} />;
