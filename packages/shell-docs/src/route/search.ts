import { replacePath } from '@agentage/shell-core';

// The search text lives in `?q=`; replaceState, so a key press adds no history entry.
export const setQuery = (text: string): void => {
  const params = new URLSearchParams(location.search);
  if (text) params.set('q', text);
  else params.delete('q');
  const query = params.toString();
  replacePath(location.pathname + (query ? `?${query}` : ''));
};
