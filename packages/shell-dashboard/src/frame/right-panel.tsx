import type { PanelTabs } from '@agentage/shell-core';
import { Maximize2, Minimize2, PanelRight } from 'lucide-react';
import { focusSoon } from './focus.js';
import { Tip } from './left-rows.js';
import { ASIDE_SPLIT, Splitter } from './splitter.js';
import { TabRow } from './tab-row.js';
import { tabId, type TabTypes } from './tab-strip.js';
import type { RightTabs } from './use-right-tabs.js';
import { asTyped } from './use-typed-tabs.js';
import { WindowBox } from './window-box.js';

const I = { className: 'i', 'aria-hidden': true } as const;
export const SHOW_RIGHT = '.chead [aria-label="Show right panel"]';
export const HIDE_RIGHT = 'aside [aria-label="Hide right panel"]';

interface Props {
  tabs: RightTabs;
  typed: PanelTabs;
  types: TabTypes;
  app?: string;
}

// The right card: tabs over one tab panel; each open typed tab has its own body node.
export const RightPanel = ({ tabs, typed, types, app }: Props) => {
  const cur = tabs.current;
  const full = tabs.mode === 'full';
  const hide = () => (tabs.closePanel(), focusSoon(SHOW_RIGHT));
  return (
    <aside className="insp panel" id="aside" aria-label="Right panel">
      <Splitter {...ASIDE_SPLIT} />
      <div className="rhead phead">
        <TabRow
          tabs={tabs}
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
          <Tip label="Hide right panel" icon={<PanelRight {...I} />} onClick={hide} />
        </div>
        <WindowBox />
      </div>
      <div
        className="rbody"
        id="rpanel"
        role="tabpanel"
        aria-labelledby={cur ? tabId(cur) : undefined}
      >
        {tabs.tabs.map((t) => (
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
