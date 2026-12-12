import { Keyboard, type LucideIcon, Palette, Server } from 'lucide-react';
import type { Platform } from '@agentage/app';
import type { ReactNode } from 'react';

export interface SettingsSection {
  id: string;
  title: string;
  icon: LucideIcon;
  // Shown only in the desktop app.
  desktop?: boolean;
}

// An extension's settings page (`agentage.app.settings`): choosing it leaves the dialog.
export interface ExtensionSettings {
  id: string;
  title: string;
  href: string;
  icon: ReactNode;
}

// The shell's own sections, in groups; a separator between groups.
const SETTINGS_GROUPS: SettingsSection[][] = [
  [
    { id: 'appearance', title: 'Appearance', icon: Palette },
    { id: 'keys', title: 'Keyboard shortcuts', icon: Keyboard },
  ],
  [{ id: 'hosts', title: 'Hosts', icon: Server, desktop: true }],
];

export const FIRST_SECTION = 'appearance';

const hit = (q: string) => (s: { title: string }) => s.title.toLowerCase().includes(q);

const shown = (platform: Platform) => (s: SettingsSection) => !s.desktop || platform === 'desktop';

export const filterGroups = (query: string, platform: Platform): SettingsSection[][] => {
  const q = query.trim().toLowerCase();
  return SETTINGS_GROUPS.map((g) =>
    g.filter(shown(platform)).filter((s) => !q || hit(q)(s))
  ).filter((g) => g.length > 0);
};

// A section the platform does not show (a link or stored state to Hosts on the web) opens the first.
export const sectionFor = (id: string, platform: Platform): string =>
  SETTINGS_GROUPS.flat().some((s) => s.id === id && shown(platform)(s)) ? id : FIRST_SECTION;

export const filterEntries = (query: string, list: ExtensionSettings[]) =>
  list.filter(hit(query.trim().toLowerCase()));
