import {
  BarChart3,
  Bell,
  Blocks,
  KeyRound,
  type LucideIcon,
  Monitor,
  Palette,
  Server,
  Shield,
  User,
} from 'lucide-react';

export interface SettingsSection {
  id: string;
  title: string;
  icon: LucideIcon;
}

// The sections of the settings dialog, in groups; a separator between groups.
export const SETTINGS_GROUPS: SettingsSection[][] = [
  [
    { id: 'account', title: 'Account', icon: User },
    { id: 'tokens', title: 'Tokens', icon: KeyRound },
    { id: 'usage', title: 'Usage', icon: BarChart3 },
  ],
  [
    { id: 'appearance', title: 'Appearance', icon: Palette },
    { id: 'notifications', title: 'Notifications', icon: Bell },
    { id: 'privacy', title: 'Privacy', icon: Shield },
  ],
  [
    { id: 'extensions', title: 'Extensions', icon: Blocks },
    { id: 'hosts', title: 'Hosts', icon: Server },
  ],
  [{ id: 'desktop', title: 'Desktop app', icon: Monitor }],
];

export const filterGroups = (query: string): SettingsSection[][] => {
  const q = query.trim().toLowerCase();
  if (!q) return SETTINGS_GROUPS;
  return SETTINGS_GROUPS.map((g) => g.filter((s) => s.title.toLowerCase().includes(q))).filter(
    (g) => g.length > 0
  );
};
