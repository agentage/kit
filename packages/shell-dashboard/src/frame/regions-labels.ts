const BOXES = '[data-region], [data-shell-area], [data-api], [data-region="notices"] > *';
const SMALL = 32;
const HALF = 7;

const clips = (el: Element) => getComputedStyle(el).overflow !== 'visible';

// Whether a label centered on the top right corner of the box would be cut by the box or an ancestor.
const cutAtEdge = (box: Element, r: DOMRect): boolean => {
  if (r.top - HALF < 0) return true;
  for (let el: Element | null = box; el; el = el.parentElement) {
    if (!clips(el)) continue;
    const c = el.getBoundingClientRect();
    if (r.top - HALF < c.top || r.right > c.right) return true;
  }
  return false;
};

// Review mode: a short box gets its label on the top edge, any other box keeps it inside.
export const placeLabels = () => {
  for (const box of document.querySelectorAll(BOXES)) {
    const r = box.getBoundingClientRect();
    const edge = r.height <= SMALL && !cutAtEdge(box, r);
    box.toggleAttribute('data-rl-edge', edge);
    box.toggleAttribute('data-rl-in', !edge && r.height <= SMALL);
  }
};
