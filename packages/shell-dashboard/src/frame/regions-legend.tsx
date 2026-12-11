import type { RegionName } from '@agentage/app';
import { useEffect, useState } from 'react';
import { placeLabels } from './regions-labels.js';

type Name = RegionName | 'main' | 'setMenu';

// The API regions of RegionName, the main body the shell always fills, and the setMenu data API.
const NAMES: Name[] = ['lead', 'actions', 'side', 'main', 'bottom', 'aside', 'setMenu', 'notices'];

const filled = (name: Name): boolean => {
  if (name === 'setMenu') return !!document.querySelector('[data-shell-area="more menu"]');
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
      frame = requestAnimationFrame(() => (setRows(read()), placeLabels()));
    };
    update();
    window.addEventListener('resize', update);
    const watch = new MutationObserver(update);
    watch.observe(document.body, { childList: true, subtree: true });
    return () => (
      watch.disconnect(),
      window.removeEventListener('resize', update),
      cancelAnimationFrame(frame)
    );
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
