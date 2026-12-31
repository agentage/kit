import { Input } from '@agentage/components/input';
import { Kbd } from '@agentage/components/kbd';
import { Search } from 'lucide-react';
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { Logo } from './logo.js';
import { plainClick } from '@agentage/shell-core';

interface Props {
  title: string | null;
  home: string;
  // The main site (a normal link) and the client navigation to this site's start page.
  site: string;
  onHome: () => void;
  sections: ReactNode;
  actions: ReactNode;
  menu: ReactNode;
  query: string;
  account: ReactNode;
  onQuery: (text: string) => void;
}

// Ctrl+K or / puts the cursor in the search field, as on most docs sites.
const useSearchKey = (field: RefObject<HTMLInputElement | null>) =>
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing =
        e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
      if ((e.key === 'k' && (e.ctrlKey || e.metaKey)) || (e.key === '/' && !typing)) {
        e.preventDefault();
        field.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [field]);

// One row: brand and section links left; the search (it filters the navbar), the app's actions and the account right.
export const TopBar = ({
  title,
  home,
  site,
  onHome,
  sections,
  actions,
  menu,
  query,
  account,
  onQuery,
}: Props) => {
  const field = useRef<HTMLInputElement>(null);
  useSearchKey(field);
  return (
    <div className="docs-top" data-region="top">
      {menu}
      <div className="docs-brand">
        <a className="docs-brand-main" href={site} aria-label="Agentage home">
          <Logo />
          <span className="word">Agentage</span>
        </a>
        {title && (
          <a
            className="docs-brand-site"
            href={home}
            aria-label={`${title} home`}
            onClick={(e) => {
              if (!plainClick(e)) return;
              e.preventDefault();
              onHome();
            }}
          >
            {title}
          </a>
        )}
      </div>
      {sections}
      <div className="docs-search" role="search">
        <Search className="i" aria-hidden="true" />
        <Input
          ref={field}
          type="search"
          className="h-9 pl-8! pr-3! min-w-0 sm:pr-16!"
          value={query}
          placeholder="Search"
          aria-label="Search the navigation"
          onChange={(e) => onQuery(e.target.value)}
        />
        <Kbd>Ctrl K</Kbd>
      </div>
      {actions}
      {account}
    </div>
  );
};
