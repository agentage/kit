import { useEffect, useRef, useState } from 'react';
import { drawLabels } from './regions-labels.js';

// `main` is the app root (the default children); the other four are `Region` names.
const REGIONS = ['lead', 'side', 'nav', 'main', 'bottom'] as const;
const has = (sel: string) => !!document.querySelector(sel);
const DATA = {
  setPages: () => has('.chead button.ttl'),
  setActions: () => has('[data-api="setActions"]'),
  // Filled when the open app registered one, open or not.
  Popup: () => has('.app[data-popups]'),
  PanelTab: () => has('.app[data-tab-types]'),
};

// The bottom section holds the shell's bar: it is filled while the app's Region shows it.
const filled = (name: string) => {
  if (name === 'bottom') return has('section.bottom:not([hidden])');
  const el = document.querySelector(`[data-region="${name}"]`);
  return !!el && el.childNodes.length > 0;
};

const read = () => ({
  regions: REGIONS.map((n) => [n, filled(n)] as const),
  data: Object.entries(DATA).map(([n, f]) => [n, f()] as const),
});

// Bottom right of the center card, where pages leave room; the window corner when it is hidden.
const place = (legend: HTMLElement) => {
  const r = document.querySelector('.center.panel')?.getBoundingClientRect();
  const show = r && r.width > 0;
  legend.style.setProperty('--legend-r', `${show ? innerWidth - r.right + 8 : 8}px`);
  legend.style.setProperty('--legend-b', `${show ? innerHeight - r.bottom + 8 : 8}px`);
};

// Runs `update` once a frame after a page change, a resize or a scroll; the labels' own changes do not count.
const useWatch = (update: () => void, own: () => (Node | null)[]) =>
  useEffect(() => {
    let frame = 0;
    const soon = () => (cancelAnimationFrame(frame), (frame = requestAnimationFrame(update)));
    const mine = (m: MutationRecord) => own().some((n) => n?.contains(m.target));
    const watch = new MutationObserver((list) => !list.every(mine) && soon());
    const attributeFilter = ['style', 'hidden'];
    watch.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributeFilter,
    });
    addEventListener('resize', soon);
    addEventListener('scroll', soon, true);
    soon();
    return () => (
      watch.disconnect(),
      removeEventListener('resize', soon),
      removeEventListener('scroll', soon, true),
      cancelAnimationFrame(frame)
    );
  }, [update, own]);

const Group = ({
  title,
  rows,
}: {
  title: string;
  rows: readonly (readonly [string, boolean])[];
}) => (
  <div>
    <b>{title}</b>
    {rows.map(([name, on]) => (
      <span key={name} className={on ? 'on' : 'off'}>
        <i>{name}</i>
        {on ? 'filled' : 'empty'}
      </span>
    ))}
  </div>
);

// Review mode only: what the open page fills, what the two outline styles mean, and the box labels.
export const RegionsLegend = () => {
  const [rows, setRows] = useState(read);
  const legend = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const [own] = useState(() => () => [legend.current, layer.current]);
  const [update] = useState(() => () => {
    setRows(read());
    if (layer.current) drawLabels(layer.current);
    if (legend.current) place(legend.current);
  });
  useWatch(update, own);
  return (
    <>
      <div className="rl-layer" ref={layer} aria-hidden="true" />
      <div className="regions-legend" ref={legend} aria-hidden="true">
        <Group title="Regions" rows={rows.regions} />
        <Group title="Data" rows={rows.data} />
        <p>
          <u className="k-region" /> solid: the app fills it. <u className="k-shell" /> dashed: the
          shell owns it.
        </p>
      </div>
    </>
  );
};
