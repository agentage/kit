import { DropdownMenu, DropdownMenuItem } from '@agentage/components/dropdown-menu';
import { Check, ChevronDown } from 'lucide-react';
import type { PageItem } from './frame.types.js';

interface Props {
  title: string;
  pages: PageItem[];
  onNavigate: (href: string) => void;
}

// The title of the actions bar: the current page (else the app); with pages it opens the page list.
export const TitleMenu = ({ title: app, pages, onNavigate }: Props) => {
  const title = pages.find((p) => p.current)?.title ?? app;
  if (!pages.length)
    return (
      <span className="ttl" data-shell-area="title">
        {title}
      </span>
    );
  return (
    <DropdownMenu
      align="start"
      trigger={
        <button className="ttl" data-shell-area="title" aria-label={`${title}, pages`}>
          {title}
          <ChevronDown className="i" aria-hidden="true" />
        </button>
      }
    >
      {pages.map((p) => (
        <DropdownMenuItem
          key={p.href}
          aria-current={p.current ? 'page' : undefined}
          onClick={() => onNavigate(p.href)}
        >
          <span className="lbl">{p.title}</span>
          <Check className={`i mcheck${p.current ? '' : ' off'}`} aria-hidden="true" />
        </DropdownMenuItem>
      ))}
    </DropdownMenu>
  );
};
