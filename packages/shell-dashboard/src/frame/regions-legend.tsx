import type { RegionName } from '@agentage/app';
import { useEffect, useState } from 'react';

// The seven API regions of RegionName plus the main body the shell always fills.
const NAMES: (RegionName | 'main')[] = [
  'lead',
  'actions',
  'side',
  'main',
  'bottom',
  'aside',
  'menu',
  'notices',
];

const filled = (name: RegionName | 'main'): boolean => {
  const el = document.querySelector(`[data-region="${name}"]`);
  return !!el && (name === 'main' || name === 'notices' || el.childNodes.length > 0);
};

const read = () => NAMES.map((n) => [n, filled(n)] as const);

// Review mode only: which regions the open page fills, and what the two outline styles mean.
export const RegionsLegend = () => {
  const [rows, setRows] = useState(read);
  useEffect(() => {
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setRows(read()));
    };
    const watch = new MutationObserver(update);
    watch.observe(document.body, { childList: true, subtree: true });
    return () => (watch.disconnect(), cancelAnimationFrame(frame));
  }, []);
  return (
    <div className="regions-legend" aria-hidden="true">
      <b>Regions on this page</b>
      {rows.map(([name, on]) => (
        <span key={name} className={on ? 'on' : 'off'}>
          <i>{name}</i>
          {on ? 'filled' : 'empty'}
        </span>
      ))}
      <p>
        <u className="k-region" /> solid: extension region. <u className="k-shell" /> dashed: shell
        area.
      </p>
    </div>
  );
};
