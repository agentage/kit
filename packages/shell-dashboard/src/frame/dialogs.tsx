import type { PopupSize } from '@agentage/app';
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
import type { RectOptions } from '../settings/use-dialog-rect.js';
import { CommandList } from './command-list.js';
import type { FrameProps } from './frame.js';
import type { Command } from './frame.types.js';
import { ShortcutsDialog } from './shortcuts-dialog.js';

export const SETTINGS = `${SHELL_POPUP}settings`;
export const PALETTE = `${SHELL_POPUP}palette`;
export const KEYS = `${SHELL_POPUP}keys`;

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

export const useOpenPopup = (popups: Popups) =>
  useSyncExternalStore(popups.subscribe, popups.current, popups.current);

// The open app popup in the settings frame; the app's body comes in as a portal.
const AppPopup = ({ popups, open }: { popups: Popups; open: string | null }) => {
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
    />
  );
};

type SettingsProps = Omit<ComponentProps<typeof SettingsDialog>, 'section' | 'onSection'>;

export const settingsOf = (p: FrameProps): SettingsProps => ({
  name: p.account.label ?? 'Not signed in',
  userId: p.extras?.userId,
  plan: p.extras?.plan,
  usage: p.extras?.usage,
  extensions: p.rows.map((r) => ({
    id: r.id,
    title: r.title,
    version: p.apps?.find((a) => a.id === r.id)?.version ?? '',
    state: r.state,
  })),
});

const ownSlots = () => ({ popups: createPopups(), tabs: createPanelTabs() });

// The popup manager and typed tabs (the shell's, or the frame's own in tests) and the settings section.
export const useFramePopups = (slots?: Pick<ShellRegions, 'popups' | 'tabs'>) => {
  const [own] = useState(ownSlots);
  const { popups, tabs: typed } = slots ?? own;
  const [section, setSection] = useState('account');
  const setSettings = useCallback(
    (s: string | null) =>
      s === null ? popups.close(SETTINGS) : (setSection(s), popups.open(SETTINGS)),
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
        {...settings}
      />
      <AppPopup popups={popups} open={open} />
    </>
  );
};
