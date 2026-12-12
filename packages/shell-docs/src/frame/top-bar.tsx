import { Input } from '@agentage/components/input';
import { Kbd } from '@agentage/components/kbd';
import { Search } from 'lucide-react';
import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { Logo } from './logo.js';

interface Props {
  title: string | null;
  home: string;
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
      <a className="docs-brand" href={home} aria-label={title ? `Agentage ${title}` : 'Agentage'}>
        <Logo />
        <span className="word" aria-hidden="true">
          Agentage
        </span>
        {title && (
          <span className="sub" aria-hidden="true">
            {title}
          </span>
        )}
      </a>
      {sections}
      <div className="docs-search" role="search">
        <Search className="i" aria-hidden="true" />
        <Input
          ref={field}
          type="search"
          className="h-9 pl-8! pr-16!"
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
