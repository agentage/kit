import { Keyboard, type LucideIcon, Palette, Server } from 'lucide-react';
import type { ReactNode } from 'react';

export interface SettingsSection {
  id: string;
  title: string;
  icon: LucideIcon;
}

// An extension's settings page (`agentage.app.settings`): choosing it leaves the dialog.
export interface ExtensionSettings {
  id: string;
  title: string;
  href: string;
  icon: ReactNode;
}

// The shell's own sections, in groups; a separator between groups.
export const SETTINGS_GROUPS: SettingsSection[][] = [
  [
    { id: 'appearance', title: 'Appearance', icon: Palette },
    { id: 'keys', title: 'Keyboard shortcuts', icon: Keyboard },
  ],
  [{ id: 'hosts', title: 'Hosts', icon: Server }],
];

export const FIRST_SECTION = 'appearance';

const hit = (q: string) => (s: { title: string }) => s.title.toLowerCase().includes(q);

export const filterGroups = (query: string): SettingsSection[][] => {
  const q = query.trim().toLowerCase();
  if (!q) return SETTINGS_GROUPS;
  return SETTINGS_GROUPS.map((g) => g.filter(hit(q))).filter((g) => g.length > 0);
};

export const filterEntries = (query: string, list: ExtensionSettings[]) =>
  list.filter(hit(query.trim().toLowerCase()));
