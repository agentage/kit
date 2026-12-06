import type { PageLink } from '@agentage/app';

export const trim = (path: string) => path.replace(/^\/+|\/+$/g, '');

// The tab of a page: the longest tab path that is the page or a folder above it; '' is the fallback.
export const activeTab = (tabs: PageLink[], page: string): string | null => {
  const here = trim(page);
  const hits = tabs
    .map((t) => trim(t.path))
    .filter((p) => p === '' || here === p || here.startsWith(`${p}/`));
  return hits.sort((a, b) => b.length - a.length)[0] ?? null;
};
