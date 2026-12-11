// Review mode: one name label per region, data API box and shell area, drawn in a fixed layer.
const BOXES = '[data-region], [data-shell-area], [data-api]';
// Test hooks of the shell, not areas an app fills.
const HOOKS = new Set(['account', 'mobile-header']);
const H = 11;
const INSET = 2;

interface Spot {
  x: number;
  y: number;
  w: number;
}

export const labelOf = (el: HTMLElement): string => {
  const { region, api, shellArea } = el.dataset;
  const empty = region === 'bottom' ? el.hidden : !el.childNodes.length;
  if (region) return `region: ${region}${empty ? ' (empty)' : ''}`;
  return api ? `api: ${api}` : `shell: ${shellArea}`;
};

const boxes = () =>
  [...document.querySelectorAll<HTMLElement>(BOXES)].filter(
    (el) =>
      !HOOKS.has(el.dataset.region ?? '') && !el.closest('[data-radix-popper-content-wrapper]')
  );

// Whether the page shows the box at this point, not a panel or popup above it.
const shows = (box: Element, x: number, y: number) => {
  const top = document.elementFromPoint(x, y);
  return !!top && (box === top || box.contains(top));
};

// Straddle the top edge, then the bottom edge; right end first, then left end; inside as a last try.
const spots = (r: DOMRect, w: number): Spot[] => {
  const xs = [r.right - INSET - w, r.left + INSET];
  const ys = [r.top - H / 2, r.bottom - H / 2, r.top + INSET, r.bottom - INSET - H];
  return ys.flatMap((y) => xs.map((x) => ({ x, y, w })));
};

const hits = (a: Spot, b: Spot) =>
  a.x < b.x + b.w + 1 && b.x < a.x + a.w + 1 && a.y < b.y + H + 1 && b.y < a.y + H + 1;

const inside = (s: Spot, area: DOMRect) =>
  s.x >= area.left && s.x + s.w <= area.right && s.y >= 0 && s.y + H <= innerHeight;

// The first free spot that stays in the panel and whose box shows under it.
const pick = (box: HTMLElement, w: number, placed: Spot[]): Spot | null => {
  const r = box.getBoundingClientRect();
  const area = (box.closest('.panel') ?? document.documentElement).getBoundingClientRect();
  const probeY = (s: Spot) => Math.min(Math.max(s.y + H / 2, r.top + 2), r.bottom - 2);
  return (
    spots(r, w).find(
      (s) =>
        inside(s, area) &&
        !placed.some((p) => hits(p, s)) &&
        shows(box, Math.min(Math.max(s.x + s.w / 2, r.left + 1), r.right - 1), probeY(s))
    ) ?? null
  );
};

const labelNode = (layer: HTMLElement, i: number, text: string, shell: boolean) => {
  const node =
    (layer.children[i] as HTMLElement | undefined) ??
    layer.appendChild(document.createElement('span'));
  node.className = shell ? 'rl-label rl-shell' : 'rl-label';
  if (node.textContent !== text) node.textContent = text;
  return node;
};

// Draws the labels; a label whose box is hidden or covered is left out.
export const drawLabels = (layer: HTMLElement) => {
  const placed: Spot[] = [];
  let i = 0;
  for (const box of boxes()) {
    const r = box.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const node = labelNode(layer, i, labelOf(box), !!box.dataset.shellArea);
    const spot = pick(box, node.offsetWidth, placed);
    if (!spot) continue;
    placed.push(spot);
    node.style.setProperty('translate', `${spot.x}px ${spot.y}px`);
    i += 1;
  }
  while (layer.children.length > i) layer.lastElementChild?.remove();
};
