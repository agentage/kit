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

const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled), select, textarea, [tabindex]:not([tabindex="-1"])';

const trap = (e: KeyboardEvent, box: HTMLElement) => {
  const all = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent);
  const first = all[0];
  const last = all.at(-1);
  if (!first || !last) return;
  const here = document.activeElement;
  if (e.shiftKey && (here === first || here === box)) (e.preventDefault(), last.focus());
  else if (!e.shiftKey && here === last) (e.preventDefault(), first.focus());
};

const EDGES: Edge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

// A modal moved by its header and resized by its edges; the library Dialog fixes its size.
export const DialogShell = ({ open, title, onClose, className, children }: Props) => {
  const panel = useRef<HTMLDivElement>(null);
  const { rect, handlers } = useDialogRect(open);
  useEffect(() => {
    if (!open) return;
    const back = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    // The page behind is inert while the dialog is open; Tab cycles inside the dialog.
    const layer = panel.current?.closest('.dlg-layer');
    const behind = [...document.body.children].filter(
      (el): el is HTMLElement => el instanceof HTMLElement && el !== layer && !el.inert
    );
    behind.forEach((el) => (el.inert = true));
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') return void (e.preventDefault(), onClose());
      if (e.key === 'Tab' && panel.current) trap(e, panel.current);
    };
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('keydown', key);
      behind.forEach((el) => (el.inert = false));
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
