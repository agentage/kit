import type { ViewSource } from '@agentage/app';
import { DropdownMenu, DropdownMenuItem } from '@agentage/components/dropdown-menu';
import { Check, ChevronDown } from 'lucide-react';
import { useSyncExternalStore, type ComponentProps } from 'react';
import type { PageItem } from './frame.types.js';

interface Props {
  title: string;
  pages: PageItem[];
  onNavigate: (href: string) => void;
}

const titleOf = (app: string, pages: PageItem[]) => pages.find((p) => p.current)?.title ?? app;

// The menu hands its trigger props to the button, so the heading holds the button and no other box.
const PageSelect = ({ title, ...trigger }: ComponentProps<'button'> & { title: string }) => (
  <h1 className="ttl-wrap" data-shell-area="title" aria-label={title}>
    <button className="ttl" aria-label={`${title}, pages`} {...trigger}>
      {title}
      <ChevronDown className="i" aria-hidden="true" />
    </button>
  </h1>
);

// Stands in for the title while the full right panel hides the center (not on a phone).
export const FullTitle = ({
  view,
  title,
  pages,
}: Omit<Props, 'onNavigate'> & { view: ViewSource }) =>
  useSyncExternalStore(view.subscribe, view.layout) === 'phone' ? null : (
    <h1 className="sr-only">{titleOf(title, pages)}</h1>
  );

// The h1 of the page: the current page (else the app); with pages it opens the page list.
export const TitleMenu = ({ title: app, pages, onNavigate }: Props) => {
  const title = titleOf(app, pages);
  if (!pages.length)
    return (
      <h1 className="ttl" data-shell-area="title">
        {title}
      </h1>
    );
  return (
    <DropdownMenu align="start" trigger={<PageSelect title={title} />}>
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
