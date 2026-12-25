import type { PreferenceDocument } from './preferences-wire.js';

// The shell's own document (no extension may take the id): { "enabled": { "<id>": false } }.
export const SHELL_DOCUMENT = 'shell';

interface RowWithApp {
  id: string;
  app: { shell?: readonly string[] };
}

// The stored choices of the user; a value that is not a boolean is no choice.
export const enabledMapOf = (doc: PreferenceDocument | undefined): Record<string, boolean> => {
  const map = doc?.['enabled'];
  if (typeof map !== 'object' || map === null || Array.isArray(map)) return {};
  return Object.fromEntries(
    Object.entries(map).filter((e): e is [string, boolean] => typeof e[1] === 'boolean')
  );
};

// The row of the app that manages the switches. The host serves app.shell only for an id that may ask.
export const managesSwitches = (row: RowWithApp): boolean =>
  row.app.shell?.includes('extensions') === true;

// No entry is on. The manager of the switches is never hidden, so a user cannot lock themselves
// out of the place that turns the others on again.
export const isEnabled = (row: RowWithApp, enabled: Record<string, boolean>): boolean =>
  managesSwitches(row) || enabled[row.id] !== false;

export const visibleRows = <R extends RowWithApp>(rows: R[], enabled: Record<string, boolean>) =>
  rows.filter((row) => isEnabled(row, enabled));
