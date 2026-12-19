import { IconButton, iconButtonVariants } from '@agentage/components/icon-button';
import { Tooltip } from '@agentage/components/tooltip';
import { ChevronRight } from 'lucide-react';
import type { MouseEvent, ReactNode } from 'react';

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
  href,
}: {
  label: string;
  icon: ReactNode;
  onClick: () => void;
  href?: string;
  className?: string;
  pressed?: boolean;
  disabled?: boolean;
}) => (
  <Tooltip content={label} delayMs={TIP_DELAY}>
    {href && !disabled ? (
      <a
        className={`${iconButtonVariants({ size: 'sm' })} ${className}`}
        aria-label={label}
        href={href}
      >
        {icon}
      </a>
    ) : (
      <IconButton
        className={className}
        label={label}
        icon={icon}
        tooltip={false}
        pressed={pressed}
        aria-disabled={disabled || undefined}
        onClick={() => !disabled && onClick()}
      />
    )}
  </Tooltip>
);

export const GroupHead = ({
  title,
  open,
  onToggle,
  children,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  children?: ReactNode;
}) => (
  <div className="ghead">
    <button className="gtitle" aria-expanded={open} onClick={onToggle}>
      {title}
      <ChevronRight className="i chev" aria-hidden="true" />
    </button>
    {children}
  </div>
);
