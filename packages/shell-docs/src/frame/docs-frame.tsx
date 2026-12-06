import type { RegionName } from '@agentage/app';
import type { ReactNode } from 'react';

interface Props {
  regionRef: (name: RegionName) => (el: HTMLElement | null) => void;
  children: ReactNode;
}

// The frame: the lead row, main and aside of the open app, and the bottom region.
export const DocsFrame = ({ regionRef, children }: Props) => (
  <div className="docs">
    <div className="docs-body">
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
