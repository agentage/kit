import type { Discovery, ExtensionRow } from './host.types.js';

export type AppExtension = ExtensionRow & { app: NonNullable<ExtensionRow['app']> };

// The rows with an app, by `agentage.app.order`, then title; each row says whether it is the
// primary extension of the host (D5): its pages are at / and /<page>, its links are bare.
export const appRows = (doc: Discovery | null): (AppExtension & { primary: boolean })[] =>
  (doc?.extensions ?? [])
    .filter((x): x is AppExtension => !!x.app)
    .sort(
      (a, b) =>
        (a.app.order ?? 1000) - (b.app.order ?? 1000) || a.app.title.localeCompare(b.app.title)
    )
    .map((x) => ({ ...x, primary: x.id === doc?.primary }));
