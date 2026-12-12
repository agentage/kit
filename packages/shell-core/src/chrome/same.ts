import type { ActionItem, PageLink } from '@agentage/app';
import { isValidElement, type ReactNode } from 'react';

export const samePages = (a: PageLink[], b: PageLink[]) =>
  a.length === b.length && a.every((p, i) => p.title === b[i]?.title && p.path === b[i]?.path);

const shallow = (a: Record<string, unknown>, b: Record<string, unknown>) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => Object.is(a[k], b[k]));
};

// An icon written inline is a new element on each render: equal by type, key and plain props.
const sameIcon = (a: ReactNode, b: ReactNode) =>
  a === b ||
  (isValidElement(a) &&
    isValidElement(b) &&
    a.type === b.type &&
    a.key === b.key &&
    shallow(a.props as Record<string, unknown>, b.props as Record<string, unknown>));

const sameItem = (x: ActionItem, y: ActionItem | undefined) =>
  !!y &&
  x.label === y.label &&
  x.href === y.href &&
  !!x.disabled === !!y.disabled &&
  !!x.pinned === !!y.pinned &&
  x.pressed === y.pressed &&
  sameIcon(x.icon, y.icon);

// The handlers do not count: a new closure on each render is the same command.
export const sameActions = (a: ActionItem[] | null, b: ActionItem[] | null) =>
  a === b || (!!a && !!b && a.length === b.length && a.every((x, i) => sameItem(x, b[i])));
