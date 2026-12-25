import type { Notice } from '@agentage/app';

const COPIED: Notice = { text: 'Link copied', kind: 'ok' };
const NOT_COPIED: Notice = { text: 'The link was not copied', kind: 'error' };

// Copies the page's URL and says in a toast whether it worked.
export const shareLink = async (notify?: (notice: Notice) => void) => {
  // Only the write is guarded: a throwing toast must not report a copied link as failed.
  const copied = await Promise.resolve()
    .then(() => navigator.clipboard.writeText(location.href))
    .then(
      () => true,
      () => false
    );
  notify?.(copied ? COPIED : NOT_COPIED);
};
