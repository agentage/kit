import type { PageLink } from '@agentage/app';
import type { MouseEvent } from 'react';
import { trim } from '../route/tabs.js';

interface Props {
  // The href of a page of the open app: bare on the primary row where the host serves it (D5).
  href: (path: string) => string;
  links: PageLink[];
  active: string | null;
  onOpen: (path: string) => void;
}

const plain = (e: MouseEvent) =>
  e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

// The top-level sections the open app gives with setPages: real links, client navigation on a plain click.
export const SectionLinks = ({ href, links, active, onOpen }: Props) => (
  <nav className="docs-sections" aria-label="Sections" data-region="tabs">
    {links.map((l) => {
      const path = trim(l.path);
      return (
        <a
          key={path}
          href={href(path)}
          aria-current={path === active ? 'page' : undefined}
          onClick={(e) => {
            if (!plain(e)) return;
            e.preventDefault();
            onOpen(path);
          }}
        >
          {l.title}
        </a>
      );
    })}
  </nav>
);
