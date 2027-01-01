import type { RegionInfo, RegionName } from '@agentage/app';
import { ChevronUp } from 'lucide-react';
import { useEffect, useState } from 'react';
import { readStore, writeStore } from '../lib/storage.js';
import { IconButton } from '@agentage/components/icon-button';
import { Tooltip } from '@agentage/components/tooltip';
import { TIP_DELAY } from './left-rows.js';
import { BOTTOM_SPLIT, Splitter } from './splitter.js';

const I = { className: 'i', 'aria-hidden': true } as const;
const keyOf = (app: string) => `ag.bot.open.${app}`;

// Open or collapsed, kept per app; the pre-paint script sets `bo` for the app of the path.
export const useBottomOpen = (app: string) => {
  const [state, setState] = useState(() => ({ app, open: readStore(keyOf(app)) === '1' }));
  if (state.app !== app) setState({ app, open: readStore(keyOf(app)) === '1' });
  const { open } = state;
  useEffect(() => void document.documentElement.classList.toggle('bo', open), [open]);
  const setOpen = (next: boolean) => {
    writeStore(keyOf(app), next ? '1' : '0');
    setState({ app, open: next });
  };
  return [open, setOpen] as const;
};

interface Props {
  // The info of the mounted `<Region name="bottom">`; none hides the panel.
  info?: RegionInfo;
  open: boolean;
  onOpen: (open: boolean) => void;
  regionRef: (name: RegionName) => (el: HTMLElement | null) => void;
}

// The bottom of the center card: the shell draws the bar from the Region's title and count.
export const BottomPanel = ({ info, open, onOpen, regionRef }: Props) => {
  const label = open ? 'Collapse bottom panel' : 'Expand bottom panel';
  const toggle = () => onOpen(!open);
  return (
    <section
      className="bottom"
      aria-label={info?.title ?? 'Bottom panel'}
      data-region="bottom"
      hidden={!info}
    >
      {open && <Splitter {...BOTTOM_SPLIT} />}
      {/* The bar is a mouse target too; the keyboard uses the toggle button. */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
      <div className="bhead" onClick={(e) => !(e.target as Element).closest('button') && toggle()}>
        <span className="btitle">{info?.title}</span>
        {!!info?.count && <span className="err">{info.count}</span>}
        <span className="sp" />
        <Tooltip content={label} delayMs={TIP_DELAY}>
          <IconButton
            className="ib"
            size="sm"
            label={label}
            icon={<ChevronUp {...I} />}
            tooltip={false}
            aria-expanded={open}
            onClick={toggle}
          />
        </Tooltip>
      </div>
      <div className="logs" ref={regionRef('bottom')} hidden={!open} />
    </section>
  );
};
