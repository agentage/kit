import { Check } from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

const ITEMS = '[role="menuitem"], [role="menuitemradio"], [role="menuitemcheckbox"]';

export interface TriggerProps {
  'aria-haspopup': 'menu';
  'aria-expanded': boolean;
  'aria-controls': string;
  onClick: () => void;
  onKeyDown: (e: KeyboardEvent) => void;
}

interface Props {
  label: string;
  trigger: (p: TriggerProps) => ReactNode;
  // Content above the items, outside the menu role (a header with a copy button).
  head?: ReactNode;
  className?: string;
  // The popup stays in the DOM while closed: an app Region renders into it.
  keepMounted?: boolean;
  menuRef?: (el: HTMLElement | null) => void;
  children?: ReactNode;
}

const itemsOf = (el: HTMLElement | null | undefined) => [
  ...(el?.querySelectorAll<HTMLElement>(ITEMS) ?? []),
];

// A shell popup menu (WAI menu button): first item focused, arrows, Home, End, Escape, Tab closes.
export const Menu = ({
  label,
  trigger,
  head,
  className,
  keepMounted,
  menuRef,
  children,
}: Props) => {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const id = useId();
  const listEl = () => document.getElementById(id);
  const focusTrigger = () =>
    document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(id)}"]`)?.focus();
  const close = (back = true) => {
    setOpen(false);
    if (back) focusTrigger();
  };
  const show = (at: 'first' | 'last' = 'first') => {
    setOpen(true);
    requestAnimationFrame(() => {
      const items = itemsOf(listEl());
      (at === 'first' ? items[0] : items.at(-1))?.focus();
    });
  };
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => !wrap.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      setOpen(false);
      document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(id)}"]`)?.focus();
    };
    document.addEventListener('pointerdown', down);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('keydown', esc);
    };
  }, [open, id]);
  const onKey = (e: KeyboardEvent) => {
    const items = itemsOf(listEl());
    const i = items.indexOf(document.activeElement as HTMLElement);
    const go = (n: number) => items[(n + items.length) % items.length]?.focus();
    if (e.key === 'Tab') return setOpen(false);
    else if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(items.length - 1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  // A pick closes the menu and gives focus back; a disabled item does nothing.
  const onClick = (e: React.MouseEvent) => {
    const item = (e.target as Element).closest(ITEMS);
    if (item && item.getAttribute('aria-disabled') !== 'true') close();
  };
  const tp: TriggerProps = {
    'aria-haspopup': 'menu',
    'aria-expanded': open,
    'aria-controls': id,
    onClick: () => (open ? close(false) : show()),
    onKeyDown: (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        show(e.key === 'ArrowDown' ? 'first' : 'last');
      }
    },
  };
  return (
    <div className="mwrap" ref={wrap}>
      {trigger(tp)}
      {(open || keepMounted) && (
        <div className={`pop ${className ?? ''}`} hidden={!open}>
          {head}
          <div
            id={id}
            role="menu"
            aria-label={label}
            className="mlist"
            data-region={menuRef ? 'menu' : undefined}
            tabIndex={-1}
            ref={menuRef}
            onClick={onClick}
            onKeyDown={onKey}
          >
            {children}
          </div>
        </div>
      )}
    </div>
  );
};

// One item of a shell menu; `checked` makes it a radio item, `disabled` keeps it focusable.
export const MenuItem = (p: {
  icon?: ReactNode;
  label: ReactNode;
  checked?: boolean;
  disabled?: boolean;
  hint?: ReactNode;
  onClick?: () => void;
}) => (
  <button
    className="mi"
    role={p.checked === undefined ? 'menuitem' : 'menuitemradio'}
    aria-checked={p.checked}
    aria-disabled={p.disabled || undefined}
    tabIndex={-1}
    onClick={p.disabled ? undefined : p.onClick}
  >
    {p.icon}
    <span className="lbl">{p.label}</span>
    {p.hint}
    {p.checked !== undefined && (
      <Check className={`i mcheck${p.checked ? '' : ' off'}`} aria-hidden="true" />
    )}
  </button>
);
