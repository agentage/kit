import type { ViewSource } from '@agentage/app';
import { IconButton } from '@agentage/components/icon-button';
import {
  navigate,
  siteOf,
  type Discovery,
  type SessionAccess,
  type ShellRegions,
} from '@agentage/shell-core';
import { BookOpen, Settings } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Help } from '../frame/center-header.js';
import { FrameDialogs, KEYS, PALETTE, useFramePopups } from '../frame/dialogs.js';
import type { Command, ShellExtras } from '../frame/frame.types.js';
import { HostSelect } from '../frame/host-select.js';
import { HOST_LABEL, initHost, kindHere } from '../frame/host-state.js';
import { HostTitle, hostTitleOf } from '../frame/host-title.js';
import { DOCS } from '../frame/links.js';
import { Logo, LogoShape } from '../frame/logo.js';
import { usePaletteKey } from '../frame/use-frame-state.js';
import { WindowBox } from '../frame/window-box.js';
import { FIRST_SECTION } from '../settings/settings-sections.js';
import { MemoryPicture } from './memory-picture.js';
import { OutLink } from './page-parts.js';
import { SignedOutBody } from './signed-out-body.js';

// A host document that is this late does not hold the page back.
const DOCUMENT_WAIT_MS = 1500;

interface Props {
  access: SessionAccess;
  discovery: Discovery | null;
  version: string;
  view: ViewSource;
  regions: Pick<ShellRegions, 'popups' | 'tabs'>;
  extras?: ShellExtras;
}

const I = { className: 'i', 'aria-hidden': true } as const;

const useLate = (ms: number) => {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), ms);
    return () => clearTimeout(timer);
  }, [ms]);
  return late;
};

const Head = ({
  access,
  discovery,
  desktop,
}: Pick<Props, 'access' | 'discovery'> & { desktop: boolean }) => {
  const local = (access.kind ?? kindHere()) === 'local';
  const title = local ? HOST_LABEL.local : hostTitleOf(discovery);
  const brand = (
    <>
      <Logo />
      <span className="so-name">agentage</span>
    </>
  );
  return (
    <header className="so-head">
      {/* A link to the site would leave the desktop window. */}
      {desktop || local ? (
        <span className="so-brand">{brand}</span>
      ) : (
        <a className="so-brand" href={siteOf(discovery)}>
          {brand}
          <span className="sr-only">, main site</span>
        </a>
      )}
      {desktop ? <HostSelect icon /> : title && <HostTitle name={{ title }} />}
    </header>
  );
};

const Foot = (p: {
  desktop: boolean;
  version: string;
  onSettings: () => void;
  onKeys: () => void;
}) => (
  <footer className="so-foot">
    {p.desktop ? (
      <>
        <IconButton
          className="ib"
          label="Settings"
          icon={<Settings {...I} />}
          tooltip={false}
          onClick={p.onSettings}
        />
        <Help onShortcuts={p.onKeys} />
      </>
    ) : (
      <OutLink href={DOCS}>Documentation</OutLink>
    )}
    <span className="so-version" data-shell-version={p.version}>
      <span className="so-word">shell </span>
      {p.version}
    </span>
  </footer>
);

const commandsOf = (onSettings: () => void): Command[] => [
  { id: 'settings', label: 'Open settings', icon: <Settings {...I} />, run: onSettings },
  {
    id: 'docs',
    label: 'Documentation',
    icon: <BookOpen {...I} />,
    run: () => void window.open(DOCS, '_blank', 'noopener'),
  },
];

// The page of a signed-out person, in place of the frame: it does what the frame does for the
// window (host select, drag area, room of the window buttons) and keeps the shell dialogs.
export const SignedOutPage = ({ access, discovery, version, view, regions, extras }: Props) => {
  const { popups, section, setSettings } = useFramePopups(regions);
  const main = useRef<HTMLElement>(null);
  const late = useLate(DOCUMENT_WAIT_MS);
  const desktop = view.platform === 'desktop';
  const { kind, session } = access;
  const pick = extras?.pickHost;
  const onSettings = () => setSettings(FIRST_SECTION);
  const ready = !!discovery || !session?.host || late;
  // Decided once, when the page first shows: a late host document must not move it.
  const [picture, setPicture] = useState<boolean | null>(null);
  if (ready && picture === null) setPicture(!!discovery?.extensions.some((x) => x.id === 'memory'));
  usePaletteKey(popups, PALETTE);
  useEffect(() => initHost(kind, pick), [kind, pick]);
  useEffect(() => void (document.title = 'Sign in - agentage'), []);
  useEffect(() => main.current?.focus(), [ready]);
  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <div className="so" data-page="sign-in" data-picture={picture || undefined}>
        <div className="so-drag" aria-hidden="true" />
        <div className="so-shape" aria-hidden="true">
          <LogoShape />
        </div>
        {ready && (
          <div className="so-column">
            <Head access={access} discovery={discovery} desktop={desktop} />
            <main id="main" ref={main} tabIndex={-1} aria-label="Sign in" data-shell-area="sign in">
              <SignedOutBody access={access} desktop={desktop} site={siteOf(discovery)} />
            </main>
            <Foot
              desktop={desktop}
              version={version}
              onSettings={onSettings}
              onKeys={() => popups.open(KEYS)}
            />
          </div>
        )}
        {picture && <MemoryPicture />}
      </div>
      <WindowBox />
      <div className="desk-reserve" aria-hidden="true" />
      <FrameDialogs
        popups={popups}
        commands={commandsOf(onSettings)}
        section={section}
        onSection={setSettings}
        settings={{ entries: [], onNavigate: navigate, platform: view.platform }}
      />
    </>
  );
};
