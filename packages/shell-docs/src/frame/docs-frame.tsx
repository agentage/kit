import type { RegionName } from '@agentage/app';
import { Sidebar, SidebarContent } from '@agentage/components/sidebar';
import type { ReactNode } from 'react';

interface Props {
  top: (slots: { actions: ReactNode }) => ReactNode;
  // What the shell draws in the navbar: the app switcher above the side region, the nav list below it.
  switcher: ReactNode;
  list: ReactNode;
  navEmpty: boolean;
  regionRef: (name: RegionName) => (el: HTMLElement | null) => void;
  children: ReactNode;
}

// The frame: head (one top bar row), the navbar (side region above the nav), then lead, main and aside of the open app, and the bottom region.
export const DocsFrame = ({ top, switcher, list, navEmpty, regionRef, children }: Props) => (
  <div className="docs">
    <header className="docs-head">
      {top({
        actions: <div className="docs-actions" data-region="actions" ref={regionRef('actions')} />,
      })}
    </header>
    <div className="docs-body">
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
