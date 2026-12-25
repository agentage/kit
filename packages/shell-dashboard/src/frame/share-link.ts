import type { Notice } from '@agentage/app';

// Copies the page's URL and says in a toast whether it worked.
export const shareLink = async (notify?: (notice: Notice) => void) => {
  try {
    await navigator.clipboard.writeText(location.href);
    notify?.({ text: 'Link copied', kind: 'ok' });
  } catch {
    notify?.({ text: 'The link was not copied', kind: 'error' });
  }
};
