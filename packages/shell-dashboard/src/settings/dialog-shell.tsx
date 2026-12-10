import { X } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

interface Props {
  open: boolean;
  title: string;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}

type Pos = { x: number; y: number };

// Keeps the whole header inside the window while it moves.
const clampTo = (p: Pos, base: DOMRect): Pos => {
  const minX = -base.left;
  const maxX = window.innerWidth - base.right;
  const minY = -base.top;
  const maxY = window.innerHeight - base.top - 44;
  return {
    x: Math.min(maxX, Math.max(minX, p.x)),
    y: Math.min(maxY, Math.max(minY, p.y)),
  };
};

const useDrag = (open: boolean) => {
  const [pos, setPos] = useState<Pos>({ x: 0, y: 0 });
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setPos({ x: 0, y: 0 });
  }
  const start = useRef<{ px: number; py: number; pos: Pos; base: DOMRect } | null>(null);
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if ((e.target as Element).closest('button') || e.button !== 0) return;
    const panel = e.currentTarget.parentElement!;
    const r = panel.getBoundingClientRect();
    const base = new DOMRect(r.left - pos.x, r.top - pos.y, r.width, r.height);
    start.current = { px: e.clientX, py: e.clientY, pos, base };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const s = start.current;
    if (!s) return;
    const next = { x: s.pos.x + e.clientX - s.px, y: s.pos.y + e.clientY - s.py };
    setPos(clampTo(next, s.base));
  };
  const onUp = () => (start.current = null);
  return { pos, handlers: { onPointerDown: onDown, onPointerMove: onMove, onPointerUp: onUp } };
};

// A modal with a header that drags it; the library Dialog fixes its width and pads its body.
export const DialogShell = ({ open, title, onClose, className, children }: Props) => {
  const panel = useRef<HTMLDivElement>(null);
  const { pos, handlers } = useDrag(open);
  useEffect(() => {
    if (!open) return;
    const back = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && (e.preventDefault(), onClose());
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key);
      back?.focus?.();
    };
  }, [open, onClose]);
  if (!open) return null;
  return createPortal(
    <div className="dlg-layer">
      <div className="dlg-backdrop" onClick={onClose} aria-hidden="true" />
      <div
        ref={panel}
        className={`dlg ${className ?? ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        style={{ transform: `translate(${pos.x}px, ${pos.y}px)` }}
      >
        <div className="dlg-head" {...handlers}>
          <h2>{title}</h2>
          <button className="ib" aria-label="Close dialog" title="Close" onClick={onClose}>
            <X className="i" aria-hidden="true" />
          </button>
        </div>
        <div className="dlg-body">{children}</div>
      </div>
    </div>,
    document.body
  );
};
