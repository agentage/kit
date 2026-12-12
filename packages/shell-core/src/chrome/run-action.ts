import type { ActionItem } from '@agentage/app';

// A menu entry: its handler, else its link (a pinned link is a real anchor in the header).
export const runAction = (it: ActionItem | undefined): void => {
  if (it?.onSelect) it.onSelect();
  else if (it?.href) location.assign(it.href);
};
