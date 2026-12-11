import { useEffect, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { PopupSize } from './app.types.js';
import { AppBoundary } from './boundary.js';
import { useAppContext } from './context.js';

export interface PopupProps {
  // The short id the app opens it by: `openPopup(id)`.
  id: string;
  title: string;
  size?: PopupSize;
  // Called when the popup closes while the app stays (Escape, the close button, another popup).
  onClose?: () => void;
  children: ReactNode;
}

// A popup the shell draws (title bar, drag, resize, focus); the body is a portal in the app's tree.
export const Popup = ({ id: popup, title, size = 'md', onClose, children }: PopupProps) => {
  const { id, regions } = useAppContext();
  const key = `${id}:${popup}`;
  const closed = useRef(onClose);
  useEffect(() => {
    closed.current = onClose;
  });
  useEffect(
    () => regions.popups.register(key, { title, size, onClose: () => closed.current?.() }),
    [regions, key, title, size]
  );
  const read = () => regions.popups.node(key);
  const node = useSyncExternalStore(regions.popups.subscribe, read, () => null);
  if (!node) return null;
  return createPortal(<AppBoundary name={`${id} popup ${popup}`}>{children}</AppBoundary>, node);
};
