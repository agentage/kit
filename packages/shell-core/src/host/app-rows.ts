import type { Discovery, ExtensionRow } from './host.types.js';

export type AppExtension = ExtensionRow & { app: NonNullable<ExtensionRow['app']> };

// The rows with an app, by `agentage.app.order`, then title.
export const appRows = (doc: Discovery | null): AppExtension[] =>
  (doc?.extensions ?? [])
    .filter((x): x is AppExtension => !!x.app)
    .sort(
      (a, b) =>
        (a.app.order ?? 1000) - (b.app.order ?? 1000) || a.app.title.localeCompare(b.app.title)
    );
