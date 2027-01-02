import { X } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { usePopupWindow } from '../frame/popup-window.js';
import { backOf, fieldWhenShown } from './dialog-focus.js';
import { DialogWindow } from './dialog-window.js';
import { SETTINGS_RECT, useDialogRect, type Edge, type RectOptions } from './use-dialog-rect.js';

interface Props {
  open: boolean;
  title: string;
  onClose: () => void;
  className?: string;
  rect?: RectOptions;
  // The body node for a portal (an app popup) and its area attribute names.
  onBody?: (el: HTMLElement | null) => void;
  bodyApi?: string;
  area?: string;
  // The first field of the body takes the focus (the body of an app popup fills a frame later).
  focusField?: boolean;
  // Ask for an OS window (the desktop); in-page when it is refused.
  windowed?: boolean;
  children?: ReactNode;
}

const FOCUSABLE =
  'a[href], button:not(:disabled), input:not(:disabled), select, textarea, [tabindex]:not([tabindex="-1"])';

const trap = (e: KeyboardEvent, box: HTMLElement) => {
  // A roving group (radios, tabs) has one Tab stop: its other items have tabIndex -1.
  const all = [...box.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => el.offsetParent && el.tabIndex >= 0
  );
  const first = all[0];
  const last = all.at(-1);
  if (!first || !last) return;
  const here = document.activeElement;
  if (e.shiftKey && (here === first || here === box)) (e.preventDefault(), last.focus());
  else if (!e.shiftKey && here === last) (e.preventDefault(), first.focus());
};

const EDGES: Edge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];

// A modal moved by its header and resized by its edges; the library Dialog fixes its size.
const DialogInPage = ({ open, title, onClose, className, children, ...p }: Props) => {
  const { onBody, bodyApi, area, focusField } = p;
  const panel = useRef<HTMLDivElement>(null);
  const { rect, handlers } = useDialogRect(open, p.rect);
  useEffect(() => {
    if (!open) return;
    const back = backOf(document.activeElement);
    panel.current?.focus();
    const stop = focusField && panel.current ? fieldWhenShown(panel.current) : undefined;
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
      stop?.();
      document.removeEventListener('keydown', key);
      behind.forEach((el) => (el.inert = false));
      back?.focus?.();
    };
  }, [open, onClose, focusField]);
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
        data-shell-area={area}
        style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
      >
        <div className="dlg-head" {...handlers('move')}>
          <h2>{title}</h2>
          <button className="ib" aria-label="Close dialog" title="Close" onClick={onClose}>
            <X className="i" aria-hidden="true" />
          </button>
        </div>
        <div className="dlg-body" ref={onBody} data-api={bodyApi}>
          {children}
        </div>
        {EDGES.map((e) => (
          <div key={e} className={`dlg-rz dlg-rz-${e}`} aria-hidden="true" {...handlers(e)} />
        ))}
      </div>
    </div>,
    document.body
  );
};

// A popup in the presentation that `frame/dialogs.tsx` picks for its key.
export const DialogShell = ({ open, windowed = false, ...p }: Props) => {
  const size = (p.rect ?? SETTINGS_RECT).size;
  const body = usePopupWindow(open && windowed, size, p.onClose);
  if (body) return <DialogWindow into={body} {...p} />;
  return <DialogInPage open={open && body === null} {...p} />;
};
