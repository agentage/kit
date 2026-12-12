import { Outline } from '@agentage/components/outline';
import type { RefObject } from 'react';
import { useActiveHeading, useHeadings } from '../route/headings.js';

// The top bar is 56 px and the section row 44 px below 1024; a heading counts as reached 24 px under it.
const REACHED = 80;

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
