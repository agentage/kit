import type { Discovery } from './host.types.js';

export const DEFAULT_SITE = 'https://agentage.io';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

// The main site origin of the host document: an https origin, or http on loopback; else the default.
export const siteOf = (doc: Pick<Discovery, 'site'> | null | undefined): string => {
  try {
    const url = new URL(doc?.site ?? '');
    const ok =
      url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname));
    return ok && !url.username && !url.password ? url.origin : DEFAULT_SITE;
  } catch {
    return DEFAULT_SITE;
  }
};
