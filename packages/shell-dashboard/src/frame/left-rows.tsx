import { Tooltip } from '@agentage/components/tooltip';
import { ChevronRight, Plus } from 'lucide-react';
import type { MouseEvent, ReactNode } from 'react';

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
  disabled,
}: {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  className?: string;
  pressed?: boolean;
  disabled?: boolean;
}) => (
  <Tooltip content={label} delayMs={TIP_DELAY}>
    <button
      className={className}
      aria-label={label}
      aria-pressed={pressed}
      aria-disabled={disabled || undefined}
      onClick={disabled ? undefined : onClick}
    >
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

export const addIcon = <Plus {...I} />;
