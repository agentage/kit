import { X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useDialogRect, type Edge } from './use-dialog-rect.js';

interface Props {
  open: boolean;
  title: string;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}

const EDGES: Edge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

// A modal moved by its header and resized by its edges; the library Dialog fixes its size.
export const DialogShell = ({ open, title, onClose, className, children }: Props) => {
  const panel = useRef<HTMLDivElement>(null);
  const { rect, handlers } = useDialogRect(open);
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
        style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
      >
        <div className="dlg-head" {...handlers('move')}>
          <h2>{title}</h2>
          <button className="ib" aria-label="Close dialog" title="Close" onClick={onClose}>
            <X className="i" aria-hidden="true" />
          </button>
        </div>
        <div className="dlg-body">{children}</div>
        {EDGES.map((e) => (
          <div key={e} className={`dlg-rz dlg-rz-${e}`} aria-hidden="true" {...handlers(e)} />
        ))}
      </div>
    </div>,
    document.body
  );
};
