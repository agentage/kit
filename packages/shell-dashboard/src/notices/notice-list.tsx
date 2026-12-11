import type { NoticeKind, RegionHost } from '@agentage/app';
import { ToastProvider, useToast } from '@agentage/components/toast';
import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { NOTICE_LIFE_MS, unreadOf, type Notices } from '@agentage/shell-core';

// The components toast variants: ok is success, error is destructive.
const TOAST_VARIANT = { ok: 'success', error: 'destructive', info: 'info' } as const;
const variantOf = (kind: NoticeKind = 'info') => TOAST_VARIANT[kind];

const Bridge = ({ notices }: { notices: Notices }) => {
  const { toast } = useToast();
  useEffect(
    () =>
      notices.onPush((n) =>
        toast({
          title: n.text,
          variant: variantOf(n.kind),
          duration: NOTICE_LIFE_MS,
        })
      ),
    [notices, toast]
  );
  return null;
};

// Each new notice is a components toast for 5 s; the history stays in the inbox.
export const Toasts = ({ notices, children }: { notices: Notices; children: ReactNode }) => (
  <ToastProvider>
    <Bridge notices={notices} />
    {children}
  </ToastProvider>
);

const KIND_LABEL = { ok: 'Done', error: 'Error', info: 'Info' } as const;

const time = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

// `?inbox=1`: the history in the aside, unread first marked; opening it clears the count.
export const InboxBody = ({ regions, notices }: { regions: RegionHost; notices: Notices }) => {
  const list = useSyncExternalStore(notices.subscribe, notices.list, notices.list);
  const node = useSyncExternalStore(
    regions.subscribe,
    () => regions.node('aside'),
    () => null
  );
  const unread = unreadOf(list);
  if (!node) return null;
  return createPortal(
    <div data-inbox="">
      <div className="ntools">
        <span>{unread ? `${unread} unread` : list.length ? 'All read' : 'All caught up'}</span>
        {unread > 0 && (
          <button className="linkbtn" onClick={notices.markAllRead}>
            Mark all read
          </button>
        )}
      </div>
      {list.map((n) => (
        <div key={n.key} className={n.read ? 'nitem read' : 'nitem'} data-kind={n.kind ?? 'info'}>
          <span className="nd" aria-hidden="true" />
          <span className="sr-only">{KIND_LABEL[n.kind ?? 'info']}: </span>
          <div>
            <b>{n.text}</b>
            <span>
              {n.app} · <time dateTime={new Date(n.at).toISOString()}>{time(n.at)}</time>
            </span>
          </div>
        </div>
      ))}
    </div>,
    node
  );
};
