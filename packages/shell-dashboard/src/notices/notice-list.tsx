import type { NoticeKind } from '@agentage/app';
import { ToastProvider, useToast } from '@agentage/components/toast';
import { useEffect, type ReactNode } from 'react';
import { NOTICE_LIFE_MS, type Notices } from '@agentage/shell-core';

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

// Each new notice is a components toast for 5 s; the shell keeps no history (no Inbox).
export const Toasts = ({ notices, children }: { notices: Notices; children: ReactNode }) => (
  <ToastProvider>
    <Bridge notices={notices} />
    {children}
  </ToastProvider>
);
