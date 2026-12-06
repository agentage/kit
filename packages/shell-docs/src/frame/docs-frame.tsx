import type { RegionName } from '@agentage/app';
import { IconButton } from '@agentage/components/icon-button';
import { Sidebar, SidebarContent } from '@agentage/components/sidebar';
import { Menu, X } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';

interface Props {
  top: (slots: { menu: ReactNode; actions: ReactNode }) => ReactNode;
  // What the shell draws in the navbar: the app switcher above the side region, the nav list below it.
  switcher: ReactNode;
  list: ReactNode;
  navEmpty: boolean;
  // Changes on each page: the drawer closes after a pick.
  pageKey: string;
  regionRef: (name: RegionName) => (el: HTMLElement | null) => void;
  children: ReactNode;
}

// The drawer is open for the page it was opened on, so a pick (a new page) closes it.
const useDrawer = (pageKey: string) => {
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
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpenOn(null);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);
  return [open, (next: boolean) => setOpenOn(next ? pageKey : null)] as const;
};

const MenuButton = ({ open, onToggle }: { open: boolean; onToggle: () => void }) => (
  <span className="docs-menu">
    <IconButton
      aria-label={open ? 'Close the navigation' : 'Open the navigation'}
      aria-expanded={open}
      icon={open ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
      onClick={onToggle}
    />
  </span>
);

// The frame: head (one top bar row), the navbar (side region above the nav), then lead, main and aside of the open app, and the bottom region.
export const DocsFrame = ({
  top,
  switcher,
  list,
  navEmpty,
  pageKey,
  regionRef,
  children,
}: Props) => {
  const [open, setOpen] = useDrawer(pageKey);
  return (
    <div className={open ? 'docs nav-open' : 'docs'}>
      <header className="docs-head">
        {top({
          menu: <MenuButton open={open} onToggle={() => setOpen(!open)} />,
          actions: (
            <div className="docs-actions" data-region="actions" ref={regionRef('actions')} />
          ),
        })}
      </header>
      {open && (
        <button
          className="docs-scrim"
          aria-label="Close the navigation"
          onClick={() => setOpen(false)}
        />
      )}
      <div className="docs-body">
        <div className="docs-navcol">
          <Sidebar
            aria-label="Navigation"
            width="w-full"
            className={navEmpty ? 'docs-nav empty' : 'docs-nav'}
            data-region="nav-bar"
          >
            <SidebarContent aria-label="Navigation menu">
              {switcher}
              <div data-region="side" ref={regionRef('side')} />
              {list}
            </SidebarContent>
          </Sidebar>
        </div>
        <div className="docs-col">
          <div className="docs-bar">
            <div className="docs-lead" data-region="lead" ref={regionRef('lead')} />
          </div>
          <div className="docs-cols">
            <main className="docs-main" data-region="main">
              {children}
            </main>
            <aside
              className="docs-aside"
              aria-label="Page details"
              data-region="aside"
              ref={regionRef('aside')}
            />
          </div>
          <div className="docs-bottom" data-region="bottom" ref={regionRef('bottom')} />
        </div>
      </div>
      <div data-region="notices" ref={regionRef('notices')} hidden />
    </div>
  );
};
