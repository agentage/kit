import { Outline } from '@agentage/components/outline';
import type { RefObject } from 'react';
import { useActiveHeading, useHeadings } from '../route/headings.js';

// A heading counts as reached 40 px under the header; a jump lands it 24 px under (scroll-margin), so it counts.
const REACHED = 96;

// "On this page": the h2 and h3 of the content with an id; the column is gone below 2 headings.
export const PageOutline = ({
  main,
  pageKey,
}: {
  main: RefObject<HTMLElement | null>;
  pageKey: string;
}) => {
  const items = useHeadings(main, pageKey);
  const active = useActiveHeading(items, REACHED);
  if (items.length < 2) return null;
  return (
    <aside className="docs-aside" aria-labelledby="docs-outline-title">
      <p className="docs-aside-title" id="docs-outline-title">
        On this page
      </p>
      <Outline
        aria-labelledby="docs-outline-title"
        items={items}
        active={active}
        onSelect={(i) => document.getElementById(items[i]!.id)?.scrollIntoView({ block: 'start' })}
      />
    </aside>
  );
};
