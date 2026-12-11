import type { RegionName } from '@agentage/app';
import { ChevronUp } from 'lucide-react';
import type { BottomState } from './frame.types.js';
import { BOTTOM_SPLIT, Splitter } from './splitter.js';

interface Props {
  bottom: BottomState | null;
  open: boolean;
  onOpen: (open: boolean) => void;
  regionRef: (name: RegionName) => (el: HTMLElement | null) => void;
}

// The bottom of the center card: the bar the app names with setBottomBar, over the `bottom` region.
export const BottomPanel = ({ bottom, open, onOpen, regionRef }: Props) => (
  <section className="bottom" aria-label={bottom?.title ?? 'Bottom panel'} hidden={!bottom}>
    <Splitter {...BOTTOM_SPLIT} />
    <button
      className="bhead"
      data-api="setBottomBar"
      aria-expanded={open}
      onClick={() => onOpen(!open)}
    >
      <span>{bottom?.title}</span>
      {!!bottom?.count && <span className="err">{bottom.count}</span>}
      <span className="sp" />
      <ChevronUp className="i" aria-hidden="true" />
    </button>
    <div className="logs" data-region="bottom" ref={regionRef('bottom')} />
  </section>
);
