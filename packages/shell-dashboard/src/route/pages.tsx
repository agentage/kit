import { navigate, plainClick } from '@agentage/shell-core';
import { BookOpen, ChevronRight, House, RefreshCw } from 'lucide-react';
import type { MouseEvent, ReactNode } from 'react';
import { DOCS } from '../frame/links.js';
import { ActionButton, ActionLink, CommandLine, PageText } from '../shell-page/page-parts.js';
import { AppIcon } from './app-icon.js';
import type { AppExtension } from './nav-rows.js';

const I = { className: 'i', 'aria-hidden': true } as const;
// The first extension to install: the market lists and installs the others.
const FIRST_INSTALL = 'agentage extension install market';

const go = (e: MouseEvent<HTMLAnchorElement>, href: string) => {
  if (!plainClick(e)) return;
  e.preventDefault();
  navigate(href);
};

const Page = ({
  name,
  title,
  text,
  children,
}: Record<'name' | 'title', string> & {
  text: ReactNode;
  children?: ReactNode;
}) => (
  <div className="sp-page" data-page={name}>
    <div className="sp-stack">
      <PageText as="h2" title={title}>
        {text}
      </PageText>
      {children}
    </div>
  </div>
);

// Always there: the start page opens the first app, or the welcome page.
const ToStart = ({ main }: { main?: boolean }) => (
  <ActionLink main={main} href="/" onClick={(e) => go(e, '/')} icon={<House {...I} />}>
    Go to the start page
  </ActionLink>
);

const Row = ({ children }: { children: ReactNode }) => <div className="sp-row">{children}</div>;

// The apps of the user, as a way on from a page with no app.
const AppList = ({ apps }: { apps: AppExtension[] }) =>
  apps.length > 0 && (
    <ul className="sp-apps" aria-label="Your apps">
      {apps.map(({ id, app }) => (
        <li key={id}>
          <a href={`/${id}`} onClick={(e) => go(e, `/${id}`)}>
            <AppIcon name={app.icon} />
            <span>{app.title}</span>
            <ChevronRight className="i sm" aria-hidden="true" />
          </a>
        </li>
      ))}
    </ul>
  );

// The shell's own home with no extension: the install command, and one way to learn.
export const NoExtensions = () => (
  <Page
    name="welcome"
    title="Install your first extension"
    text="Extensions add the apps that you use here. Run this command on the host, then reload this page."
  >
    <CommandLine command={FIRST_INSTALL} />
    <Row>
      <ActionButton main icon={<RefreshCw {...I} />} onClick={() => location.reload()}>
        Reload
      </ActionButton>
      <ActionLink href={DOCS} target="_blank" rel="noopener noreferrer" icon={<BookOpen {...I} />}>
        <span>
          Build your own<span className="sr-only">, opens in a new window</span>
        </span>
      </ActionLink>
    </Row>
  </Page>
);

// The host document, the session or the preferences do not come.
export const NoAnswer = () => (
  <Page name="no-answer" title="This host does not answer" text="We could not read your apps.">
    <Row>
      <ActionButton main icon={<RefreshCw {...I} />} onClick={() => location.reload()}>
        Try again
      </ActionButton>
    </Row>
  </Page>
);

export const NotFound = ({ path, apps }: { path: string; apps: AppExtension[] }) => (
  <Page
    name="not-found"
    title="Nothing is at this address"
    text={
      <>
        No app on this host answers <code className="mono">{path}</code>.
        {apps.length > 0 && ' Open one of your apps.'}
      </>
    }
  >
    <AppList apps={apps} />
    <Row>
      <ToStart main={!apps.length} />
    </Row>
  </Page>
);

interface Gone {
  title: string;
  // The app that installs the others and turns them on, when the host has one.
  manager?: AppExtension;
}

export const Removed = ({ title, apps, manager }: Gone & { apps: AppExtension[] }) => (
  <Page
    name="removed"
    title={`${title} is no longer on this host`}
    text={`It was removed while this page was open.${
      manager ? ` Open another app, or look for it in ${manager.app.title}.` : ''
    }`}
  >
    <AppList apps={apps} />
    <Row>
      <ToStart main={!apps.length} />
    </Row>
  </Page>
);

// An installed app the user switched off: hidden from the nav, and here when opened by its URL.
export const SwitchedOff = ({ title, manager }: Gone) => (
  <Page
    name="switched-off"
    title={`${title} is off for you`}
    text="You switched it off, so it is not in your list. Turn it on again to open this page."
  >
    <Row>
      {manager && (
        <ActionLink
          main
          href={`/${manager.id}`}
          onClick={(e) => go(e, `/${manager.id}`)}
          icon={<AppIcon name={manager.app.icon} />}
        >
          Turn it on in {manager.app.title}
        </ActionLink>
      )}
      <ToStart main={!manager} />
    </Row>
  </Page>
);
