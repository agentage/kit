import type { Platform, PopupSize } from '@agentage/app';
import {
  createPanelTabs,
  createPopups,
  SHELL_POPUP,
  type Popups,
  type ShellRegions,
} from '@agentage/shell-core';
import { useCallback, useState, useSyncExternalStore, type ComponentProps } from 'react';
import { DialogShell } from '../settings/dialog-shell.js';
import { SettingsDialog } from '../settings/settings-dialog.js';
import { FIRST_SECTION } from '../settings/settings-sections.js';
import type { RectOptions } from '../settings/use-dialog-rect.js';
import { CommandList } from './command-list.js';
import type { FrameProps } from './frame.js';
import type { Command } from './frame.types.js';
import { focusPopupWindow } from './popup-window.js';
import { ShortcutsDialog } from './shortcuts-dialog.js';

export const SETTINGS = `${SHELL_POPUP}settings`;
export const PALETTE = `${SHELL_POPUP}palette`;
export const KEYS = `${SHELL_POPUP}keys`;

// The popups that open in their own OS window on the desktop; the others stay in the page.
const WINDOWED = [SETTINGS];
const isWindowed = (key: string | null, platform: Platform) =>
  platform === 'desktop' && key !== null && WINDOWED.includes(key);

const rect = (w: number, h: number, minW: number, minH: number): RectOptions => ({
  size: { w, h },
  min: { w: minW, h: minH },
  key: null,
});
const SIZES: Record<PopupSize, RectOptions> = {
  sm: rect(440, 240, 320, 180),
  md: rect(560, 400, 400, 240),
  lg: rect(800, 560, 560, 360),
};

const useOpenPopup = (popups: Popups) =>
  useSyncExternalStore(popups.subscribe, popups.current, popups.current);

interface AppPopupProps {
  popups: Popups;
  open: string | null;
  platform: Platform;
}

// The open app popup in the settings frame; the app's body comes in as a portal.
const AppPopup = ({ popups, open, platform }: AppPopupProps) => {
  const close = useCallback(() => open && popups.close(open), [popups, open]);

  const spec = open ? popups.spec(open) : undefined;
  if (!open || !spec) return null;
  return (
    <DialogShell
      key={open}
      open
      title={spec.title}
      onClose={close}
      className={`popup popup-${spec.size}`}
      rect={SIZES[spec.size]}
      onBody={popups.setNode}
      focusField
      bodyApi="<Popup>"
      area="popup"
      windowed={isWindowed(open, platform)}
    />
  );
};

type SettingsProps = Omit<
  ComponentProps<typeof SettingsDialog>,
  'section' | 'onSection' | 'windowed'
>;

export const settingsOf = (p: FrameProps): SettingsProps => ({
  entries: p.rows.flatMap((r) => (r.settings ? [{ id: r.id, icon: r.icon, ...r.settings }] : [])),
  onNavigate: p.onNavigate,
  platform: p.view.platform,
});

const ownSlots = () => ({ popups: createPopups(), tabs: createPanelTabs() });

// The popup manager and typed tabs (the shell's, or the frame's own in tests) and the settings section.
export const useFramePopups = (slots?: Pick<ShellRegions, 'popups' | 'tabs'>) => {
  const [own] = useState(ownSlots);
  const { popups, tabs: typed } = slots ?? own;
  const [section, setSection] = useState(FIRST_SECTION);
  const setSettings = useCallback(
    (s: string | null) =>
      s === null
        ? popups.close(SETTINGS)
        : (setSection(s), popups.open(SETTINGS), focusPopupWindow()),
    [popups]
  );
  const count = useSyncExternalStore(popups.subscribe, popups.count, popups.count);
  return { popups, typed, section, setSettings, count };
};

interface Props {
  popups: Popups;
  commands: Command[];
  section: string;
  onSection: (id: string | null) => void;
  settings: SettingsProps;
}

// Every popup of the frame, one open at a time: the command list, the shortcuts, settings, an app's.
export const FrameDialogs = ({ popups, commands, section, onSection, settings }: Props) => {
  const open = useOpenPopup(popups);
  const palette = useCallback(
    (on: boolean) => (on ? popups.open(PALETTE) : popups.close(PALETTE)),
    [popups]
  );
  const keysOff = useCallback(() => popups.close(KEYS), [popups]);
  return (
    <>
      <CommandList open={open === PALETTE} onOpenChange={palette} commands={commands} />
      <ShortcutsDialog open={open === KEYS} onClose={keysOff} />
      <SettingsDialog
        section={open === SETTINGS ? section : null}
        onSection={onSection}
        windowed={isWindowed(SETTINGS, settings.platform)}
        {...settings}
      />
      <AppPopup popups={popups} open={open} platform={settings.platform} />
    </>
  );
};
