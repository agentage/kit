import { useEffect } from 'react';

// While the tab is visible the session is read again this often, to catch an expiry.
export const SESSION_CHECK_MS = 5 * 60_000;

// The session is read again when the tab shows again, and on one timer while it is visible.
export const useSessionWatch = (reload: () => unknown, everyMs = SESSION_CHECK_MS) =>
  useEffect(() => {
    const visible = () => document.visibilityState === 'visible';
    const onShow = () => visible() && reload();
    document.addEventListener('visibilitychange', onShow);
    const timer = setInterval(onShow, everyMs);
    return () => {
      document.removeEventListener('visibilitychange', onShow);
      clearInterval(timer);
    };
  }, [reload, everyMs]);
