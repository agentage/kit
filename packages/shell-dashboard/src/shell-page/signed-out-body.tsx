import type { ProviderLink, SessionAccess } from '@agentage/shell-core';
import { CircleAlert, Cloud, ExternalLink, LogIn, Mail, Monitor, RefreshCw } from 'lucide-react';
import { pickHost } from '../frame/host-state.js';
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

// The session read failed, or the host sent no link the shell may follow.
const Failed = ({ failed, local }: { failed: boolean; local: boolean }) => (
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
    <ActionButton main icon={<RefreshCw {...I} />} onClick={() => location.reload()}>
      Try again
    </ActionButton>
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

const Desktop = ({ local, signIn, site }: { local: boolean; signIn: string; site: string }) => (
  <>
    <PageText as="h1" title="Sign in to agentage">
      {local
        ? 'This window shows the apps on your computer. Use them with your agentage account.'
        : cloudText()}
    </PageText>
    <div className="so-actions">
      <ActionLink
        main
        data-sign-in
        href={signIn}
        icon={local ? <ExternalLink {...I} /> : <LogIn {...I} />}
      >
        {local ? 'Sign in with your browser' : 'Sign in'}
      </ActionLink>
      {local ? (
        <ActionButton icon={<Cloud {...I} />} onClick={() => pickHost('cloud')}>
          Use Cloud in this window
        </ActionButton>
      ) : (
        <ActionButton icon={<Monitor {...I} />} onClick={() => pickHost('local')}>
          Use this computer instead
        </ActionButton>
      )}
    </div>
    <Terms site={site} />
  </>
);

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
  const local = access.kind === 'local';
  const failed = !access.session?.host;
  if (failed || !signIn) return <Failed failed={failed} local={local} />;
  if (desktop) return <Desktop local={local} signIn={signIn} site={site} />;
  if (local) return <Terminal />;
  return <CloudPage providers={providers} signIn={signIn} site={site} />;
};
