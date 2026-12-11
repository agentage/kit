import type { RegionName } from '@agentage/app';
import { Maximize2, Minimize2, PanelRight } from 'lucide-react';
import type { ReactNode } from 'react';
import { focusSoon } from './focus.js';
import type { NavRow, RightTab } from './frame.types.js';
import { Tip } from './left-rows.js';
import { ASIDE_SPLIT, Splitter } from './splitter.js';
import { TabRow } from './tab-row.js';
import { tabId } from './tab-strip.js';
import type { PanelTabs } from '@agentage/shell-core';
import { keyOf, type RightTabs } from './use-right-tabs.js';
import { asTyped } from './use-typed-tabs.js';
import type { TabTypes } from './tab-strip.js';
import { WindowBox } from './window-box.js';

export { appTab } from './tab-strip.js';

const I = { className: 'i', 'aria-hidden': true } as const;
const NO_ASIDE = 'No details for this page';

interface Props {
  tabs: RightTabs;
  rows: NavRow[];
  regionRef: (name: RegionName) => (el: HTMLElement | null) => void;
  panel?: (app: string) => ReactNode;
  typed: PanelTabs;
  types: TabTypes;
  app?: string;
}

const AppTabBody = ({ tab, panel }: { tab: RightTab; panel?: (app: string) => ReactNode }) => (
  <div className="rapp" data-app-tab={tab.app}>
    {panel?.(tab.app ?? '') ?? (
      <p className="muted rplace">{tab.title} shows here when the app gives a side panel view.</p>
    )}
  </div>
);

// The right card: tabs over one tab panel; one aside region node stays mounted for the app's aside.
export const RightPanel = ({ tabs, rows, regionRef, panel, typed, types, app }: Props) => {
  const cur = tabs.current;
  const full = tabs.mode === 'full';
  const hide = () => (tabs.closePanel(), focusSoon('.chead [aria-label="Show side panel"]'));
  return (
    <aside
      className="insp panel"
      data-aside-key={keyOf(cur) ?? undefined}
      id="aside"
      aria-label="Side panel"
    >
      <Splitter {...ASIDE_SPLIT} />
      <div className="rhead phead">
        <TabRow
          tabs={tabs}
          rows={rows}
          types={types}
          app={app}
          onType={(type) => app && typed.openTab(app, type)}
        />
        <div className="ricons" data-shell-area="panel">
          <Tip
            label={full ? 'Restore' : 'Expand'}
            icon={full ? <Minimize2 {...I} /> : <Maximize2 {...I} />}
            onClick={() => tabs.setMode(full ? 'split' : 'full')}
          />
          <Tip label="Hide side panel" icon={<PanelRight {...I} />} onClick={hide} />
        </div>
        <WindowBox />
      </div>
      <div
        className="rbody"
        id="rpanel"
        role="tabpanel"
        aria-labelledby={cur ? tabId(cur) : undefined}
      >
        <div
          className="abody"
          data-region="aside"
          ref={regionRef('aside')}
          hidden={cur?.kind === 'app' || cur?.kind === 'typed'}
        />
        {(cur?.kind === 'details' || cur?.kind === 'inspect') && (
          <p className="muted rplace noaside">{NO_ASIDE}</p>
        )}
        {cur?.kind === 'app' && <AppTabBody tab={cur} panel={panel} />}
        {tabs.tabs
          .filter((t) => t.kind === 'typed')
          .map((t) => (
            <div
              key={t.id}
              className="rapp rtyped"
              data-api="<PanelTab>"
              hidden={t.id !== cur?.id}
              ref={typed.ref(asTyped(t))}
            />
          ))}
      </div>
    </aside>
  );
};
