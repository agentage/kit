import type { RegionName } from '@agentage/app';
import { IconButton } from '@agentage/components/icon-button';
import { Menu, X } from 'lucide-react';
import { PageOutline } from './page-outline.js';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';

interface Props {
  top: (slots: { menu: ReactNode }) => ReactNode;
  // The app switcher and the page groups the shell draws in the navbar, around the app's side and nav regions.
  switcher: ReactNode;
  groups: ReactNode;
  // The link actions of the app as drawer rows (the top bar hides its actions on a phone).
  links: ReactNode;
  navEmpty: boolean;
  // Changes on each page: the drawer closes after a pick.
  pageKey: string;
  regionRef: (name: RegionName) => (el: HTMLElement | null) => void;
  children: ReactNode;
}

// The drawer is open for the page it was opened on, so a pick (a new page) closes it.
const useDrawer = (pageKey: string, button: RefObject<HTMLButtonElement | null>) => {
  const [openOn, setOpenOn] = useState<string | null>(null);
  const open = openOn === pageKey;
  // A page change closes it for good: coming back to the page does not open it again.
  const [seen, setSeen] = useState(pageKey);
  if (seen !== pageKey) {
    setSeen(pageKey);
    setOpenOn(null);
  }
  useEffect(() => {
    if (!open) return;
    // Escape gives the focus back to the menu button that opened the drawer.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpenOn(null);
      button.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, button]);
  return [open, (next: boolean) => setOpenOn(next ? pageKey : null)] as const;
};

interface MenuProps {
  open: boolean;
  onToggle: () => void;
  button: RefObject<HTMLButtonElement | null>;
}

const MenuButton = ({ open, onToggle, button }: MenuProps) => (
  <span className="docs-menu">
    <IconButton
      ref={button}
      label={open ? 'Close the navigation' : 'Open the navigation'}
      tooltip={false}
      aria-expanded={open}
      icon={open ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
      onClick={onToggle}
    />
  </span>
);

// The frame: head (one top bar row), the navbar (switcher, side and nav regions), then lead, main and bottom.
export const DocsFrame = (props: Props) => {
  const { top, switcher, groups, links, navEmpty, pageKey, regionRef, children } = props;
  const button = useRef<HTMLButtonElement>(null);
  const main = useRef<HTMLElement>(null);
  const [open, setOpen] = useDrawer(pageKey, button);
  return (
    <div className={open ? 'docs nav-open' : 'docs'}>
      <header className="docs-head">
        {top({ menu: <MenuButton open={open} onToggle={() => setOpen(!open)} button={button} /> })}
      </header>
      {open && (
        <button
          className="docs-scrim"
          aria-label="Close the navigation"
          tabIndex={-1}
          onClick={() => setOpen(false)}
        />
      )}
      <div className="docs-body">
        <div className="docs-navcol">
          <nav
            aria-label="Navigation"
            className={navEmpty ? 'docs-nav empty' : 'docs-nav'}
            data-region="nav-bar"
          >
            {switcher}
            <div data-region="side" ref={regionRef('side')} />
            {groups}
            <div data-region="nav" ref={regionRef('nav')} />
            {links}
          </nav>
        </div>
        <div className="docs-col">
          <div className="docs-bar">
            <div className="docs-lead" data-region="lead" ref={regionRef('lead')} />
          </div>
          <div className="docs-cols">
            <main className="docs-main" data-region="main" ref={main}>
              {children}
            </main>
            <PageOutline main={main} pageKey={pageKey} />
          </div>
          <div className="docs-bottom" data-region="bottom" ref={regionRef('bottom')} />
        </div>
      </div>
    </div>
  );
};
