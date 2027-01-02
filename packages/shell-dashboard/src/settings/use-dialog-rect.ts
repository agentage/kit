import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { readStore, writeStore } from '../lib/storage.js';

export type Edge = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
type Rect = { x: number; y: number; w: number; h: number };
type Size = { w: number; h: number };

const MARGIN = 24;

// The first size, the smallest size and the storage key of the size (null keeps none).
export interface RectOptions {
  size: Size;
  min: Size;
  key: string | null;
}

export const SETTINGS_RECT: RectOptions = {
  size: { w: 1020, h: 800 },
  min: { w: 720, h: 480 },
  key: 'ag.dlg.size',
};

// Pointer moves are window px; CSS zoom on <html> makes a CSS px larger.
export const zoomOf = () =>
  Number(getComputedStyle(document.documentElement).getPropertyValue('--z')) || 1;
const view = () => ({ w: window.innerWidth / zoomOf(), h: window.innerHeight / zoomOf() });
const clampN = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));

const fit = (r: Rect, min: Size): Rect => {
  const v = view();
  const w = clampN(r.w, Math.min(min.w, v.w), v.w);
  const h = clampN(r.h, Math.min(min.h, v.h), v.h);
  return { w, h, x: clampN(r.x, 0, v.w - w), y: clampN(r.y, 0, v.h - h) };
};

const centred = (s: Size, min: Size): Rect => {
  const v = view();
  return fit({ ...s, x: (v.w - s.w) / 2, y: (v.h - s.h) / 2 }, min);
};

const initialSize = ({ size, key }: RectOptions): Size => {
  const v = view();
  const saved = key ? readStore(key)?.split('x').map(Number) : undefined;
  if (saved?.length === 2 && saved.every((n) => n > 0)) return { w: saved[0]!, h: saved[1]! };
  return { w: Math.min(size.w, v.w - 2 * MARGIN), h: Math.min(size.h, v.h - 2 * MARGIN) };
};

// Moves one edge (or two for a corner); the opposite edges stay where they are.
const resize = (r: Rect, edge: Edge, dx: number, dy: number, min: Size): Rect => {
  const v = view();
  let { x, y, w, h } = r;
  const minW = Math.min(min.w, v.w);
  const minH = Math.min(min.h, v.h);
  if (edge.includes('e')) w = clampN(w + dx, minW, v.w - x);
  if (edge.includes('s')) h = clampN(h + dy, minH, v.h - y);
  if (edge.includes('w')) {
    const right = x + w;
    x = clampN(x + dx, 0, right - minW);
    w = right - x;
  }
  if (edge.includes('n')) {
    const bottom = y + h;
    y = clampN(y + dy, 0, bottom - minH);
    h = bottom - y;
  }
  return { x, y, w, h };
};

type Drag = { px: number; py: number; rect: Rect; edge: Edge | 'move' };

// The dialog box: kept size, centred on each open, moved by the header, resized by edges and corners.
export const useDialogRect = (open: boolean, o: RectOptions = SETTINGS_RECT) => {
  const { min } = o;
  const [rect, setRect] = useState<Rect>(() => centred(initialSize(o), min));
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setRect(centred({ w: rect.w, h: rect.h }, min));
  }
  const [, setTick] = useState(0);
  useEffect(() => {
    const on = () => setTick((t) => t + 1);
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  const drag = useRef<Drag | null>(null);
  const last = useRef<Rect | null>(null);
  const shown = fit(rect, min);

  const begin = (edge: Drag['edge']) => (e: PointerEvent<HTMLElement>) => {
    if (e.button !== 0 || (edge === 'move' && (e.target as Element).closest('button'))) return;
    e.preventDefault();
    drag.current = { px: e.clientX, py: e.clientY, rect: shown, edge };
    document.body.classList.add('dragging', edge === 'move' ? 'drag-move' : `drag-${edge}`);
    // On window: a fast pointer leaves the thin handle before any capture holds.
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end, { once: true });
    window.addEventListener('pointercancel', end, { once: true });
  };
  const move = (e: { clientX: number; clientY: number }) => {
    const d = drag.current;
    if (!d) return;
    const z = zoomOf();
    const dx = (e.clientX - d.px) / z;
    const dy = (e.clientY - d.py) / z;
    const r = d.rect;
    last.current =
      d.edge === 'move'
        ? fit({ ...r, x: r.x + dx, y: r.y + dy }, min)
        : resize(r, d.edge, dx, dy, min);
    setRect(last.current);
  };
  const end = () => {
    const d = drag.current;
    if (!d) return;
    drag.current = null;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', end);
    window.removeEventListener('pointercancel', end);
    document.body.classList.remove('dragging', 'drag-move', `drag-${d.edge}`);
    const r = last.current;
    if (d.edge !== 'move' && r && o.key) writeStore(o.key, `${Math.round(r.w)}x${Math.round(r.h)}`);
  };
  const handlers = (edge: Drag['edge']) => ({
    onPointerDown: begin(edge),
  });
  return { rect: shown, handlers };
};
