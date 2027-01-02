import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { overlayPopup } from '../frame/popup-window.js';
import { fieldWhenShown } from './dialog-focus.js';

interface Props {
  // The body of the child document.
  into: HTMLElement;
  title: string;
  onClose: () => void;
  className?: string;
  onBody?: (el: HTMLElement | null) => void;
  bodyApi?: string;
  area?: string;
  focusField?: boolean;
  children?: ReactNode;
}

// After the title in the DOM: a later no-drag region cuts its block out of the drag region.
const WindowHead = ({ title }: { title: string }) => (
  <div className="dlg-head">
    <h2>{title}</h2>
    <div className="desk-reserve" aria-hidden="true" />
  </div>
);

// A popup in its own OS window: the desktop owns the move, the resize and the close.
export const DialogWindow = ({ into, title, onClose, className, children, ...p }: Props) => {
  const { onBody, bodyApi, area, focusField } = p;
  const panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const box = panel.current;
    if (!box) return;
    const doc = box.ownerDocument;
    box.focus();
    const stop = focusField ? fieldWhenShown(box) : undefined;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') (e.preventDefault(), onClose());
    };
    doc.addEventListener('keydown', key);
    return () => {
      stop?.();
      doc.removeEventListener('keydown', key);
    };
  }, [onClose, focusField]);
  useEffect(() => {
    if (panel.current) panel.current.ownerDocument.title = title;
  }, [title]);
  return createPortal(
    <main
      ref={panel}
      className={`dlg-window ${className ?? ''}`}
      aria-label={title}
      tabIndex={-1}
      data-shell-area={area}
    >
      {overlayPopup() && <WindowHead title={title} />}
      <div className="dlg-body" ref={onBody} data-api={bodyApi}>
        {children}
      </div>
    </main>,
    into
  );
};
