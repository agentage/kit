import { ToastProvider, useToast } from '@agentage/components/toast';
import { NOTICE_LIFE_MS, type Notices } from '@agentage/shell-core';
import { useEffect, type ReactNode } from 'react';

// The components toast variants: ok is success, error is destructive.
const VARIANT = { ok: 'success', error: 'destructive', info: 'info' } as const;

const Bridge = ({ notices }: { notices: Notices }) => {
  const { toast } = useToast();
  useEffect(
    () =>
      notices.onPush((n) =>
        toast({ title: n.text, variant: VARIANT[n.kind ?? 'info'], duration: NOTICE_LIFE_MS })
      ),
    [notices, toast]
  );
  return null;
};

// Each notice an app sends is a toast for a few seconds; this shell has no inbox.
export const Toasts = ({ notices, children }: { notices: Notices; children: ReactNode }) => (
  <ToastProvider>
    <Bridge notices={notices} />
    {children}
  </ToastProvider>
);
