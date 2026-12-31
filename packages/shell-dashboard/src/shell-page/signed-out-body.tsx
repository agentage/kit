import type { ProviderLink, SessionAccess } from '@agentage/shell-core';
import {
  CircleAlert,
  Cloud,
  ExternalLink,
  House,
  LogIn,
  Mail,
  Monitor,
  RefreshCw,
} from 'lucide-react';
import { useCallback, useState } from 'react';
import { HOST_LABEL, kindHere, pickHost } from '../frame/host-state.js';
import { DesktopWaiting } from './desktop-waiting.js';
import { ActionButton, ActionLink, CommandLine, OutLink, PageText } from './page-parts.js';
import { PROVIDER } from './provider-marks.js';

const I = { className: 'i', 'aria-hidden': true } as const;
const SETUP = 'agentage setup';

interface Props {
  access: Pick<SessionAccess, 'session' | 'kind' | 'signIn' | 'providers'>;
  desktop: boolean;
  // The origin of the main site, for the terms.
  site: string;
}

const Terms = ({ site }: { site: string }) => (
  <p className="so-note">
    Your first sign-in creates an account. By continuing you agree to the{' '}
    <OutLink href={`${site}/terms`}>Terms</OutLink> and the{' '}
    <OutLink href={`${site}/privacy`}>Privacy Policy</OutLink>.
  </p>
);

const OtherHost = ({ local }: { local: boolean }) => {
  const other = local ? 'cloud' : 'local';
  return (
    <ActionButton
      icon={local ? <Cloud {...I} /> : <Monitor {...I} />}
      onClick={() => pickHost(other)}
    >
      Use {HOST_LABEL[other]} in this window
    </ActionButton>
  );
};

// The session read failed, or the host sent no link the shell may follow.
const Failed = ({
  failed,
  local,
  desktop,
  site,
}: Pick<Props, 'desktop' | 'site'> & { failed: boolean; local: boolean }) => (
  <>
    <PageText as="h1" title={failed ? 'This host does not answer' : 'You cannot sign in here now'}>
      {failed
        ? 'We could not check if you are signed in.'
        : 'This host did not say where you can sign in.'}{' '}
      Your data is not affected by this page.
    </PageText>
    <div className="so-alert" role="alert">
      <CircleAlert {...I} />
      <span>
        {location.host} sent no {failed ? 'session' : 'sign-in link'}.
        {!failed && local && ` Run ${SETUP} in a terminal.`}
      </span>
    </div>
    <div className="so-actions">
      <ActionButton main icon={<RefreshCw {...I} />} onClick={() => location.reload()}>
        Try again
      </ActionButton>
      {desktop ? (
        <OtherHost local={local} />
      ) : (
        <ActionLink href={site} icon={<House {...I} />}>
          Go to {new URL(site).host}
        </ActionLink>
      )}
    </div>
  </>
);

// A browser cannot start the cli, so the page of the local host gives its command.
const Terminal = () => (
  <>
    <PageText as="h1" title="Sign in from a terminal">
      This page runs on your computer. Run this command, then finish in the browser tab that opens.
    </PageText>
    <CommandLine command={SETUP} />
    <p className="so-note">This page shows your account a few seconds after you sign in.</p>
  </>
);

const cloudText = () => `Use the apps on ${location.host} with your agentage account.`;

interface DesktopProps {
  signIn: string;
  site: string;
}

const DesktopCloud = ({ signIn, site }: DesktopProps) => (
  <>
    <PageText as="h1" title="Sign in to agentage">
      {cloudText()}
    </PageText>
    <div className="so-actions">
      <ActionLink main data-sign-in href={signIn} icon={<LogIn {...I} />}>
        Sign in
      </ActionLink>
      <OtherHost local={false} />
    </div>
    <Terms site={site} />
  </>
);

const DesktopLocal = ({ signIn, site }: DesktopProps) => {
  const [waiting, setWaiting] = useState(false);
  const onEnd = useCallback(() => setWaiting(false), []);
  if (waiting) return <DesktopWaiting signIn={signIn} onEnd={onEnd} />;
  return (
    <>
      <PageText as="h1" title="Sign in to agentage">
        This window shows the apps on your computer. Use them with your agentage account.
      </PageText>
      <div className="so-actions">
        {/* After the click is done: the link must be on the page while the window reads it. */}
        <ActionLink
          main
          data-sign-in
          href={signIn}
          icon={<ExternalLink {...I} />}
          onClick={() => setTimeout(() => setWaiting(true))}
        >
          Sign in with your browser
        </ActionLink>
        <OtherHost local />
      </div>
      <Terms site={site} />
    </>
  );
};

const Providers = ({ list }: { list: ProviderLink[] }) => (
  <>
    <div className="so-actions">
      {list.map(({ id, href }) => (
        <ActionLink key={id} href={href} icon={PROVIDER[id].mark}>
          Continue with {PROVIDER[id].label}
        </ActionLink>
      ))}
    </div>
    <div className="so-or">or</div>
  </>
);

const CloudPage = ({
  providers,
  signIn,
  site,
}: {
  providers?: ProviderLink[];
  signIn: string;
  site: string;
}) => (
  <>
    <PageText as="h1" title="Sign in to agentage">
      {cloudText()}
    </PageText>
    <div className="so-ways">
      {providers && <Providers list={providers} />}
      <ActionLink main data-sign-in href={signIn} icon={providers && <Mail {...I} />}>
        {providers ? 'Continue with email' : 'Continue'}
      </ActionLink>
    </div>
    <Terms site={site} />
  </>
);

// The one way in that fits this host and this window.
export const SignedOutBody = ({ access, desktop, site }: Props) => {
  const { signIn, providers } = access;
  const local = (access.kind ?? kindHere()) === 'local';
  const failed = !access.session?.host;
  if (failed || !signIn) return <Failed {...{ failed, local, desktop, site }} />;
  if (local && desktop) return <DesktopLocal signIn={signIn} site={site} />;
  if (local) return <Terminal />;
  if (desktop) return <DesktopCloud signIn={signIn} site={site} />;
  return <CloudPage providers={providers} signIn={signIn} site={site} />;
};
