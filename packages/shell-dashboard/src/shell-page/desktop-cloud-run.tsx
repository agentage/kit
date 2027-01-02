import { returnHere } from '@agentage/shell-core';
import { CircleAlert, ExternalLink, LogIn } from 'lucide-react';
import { useCallback, useState } from 'react';
import { RUN_PATH, runResultOf, type RunResult } from './desktop-run.js';
import { DesktopWaiting } from './desktop-waiting.js';
import { ActionLink, cloudText, OtherHost, PageText, Terms } from './page-parts.js';

const I = { className: 'i', 'aria-hidden': true } as const;

const FAULT = {
  ended: 'The sign-in did not finish in time.',
  failed: 'The sign-in did not work. Check your connection.',
};

const Result = ({ result }: { result: RunResult }) =>
  result === 'cancelled' ? (
    <div className="so-status" role="status">
      You cancelled the sign-in.
    </div>
  ) : (
    <div className="so-alert" role="alert">
      <CircleAlert {...I} />
      <span>{FAULT[result]}</span>
    </div>
  );

// The auth page in this window; it comes back to this page without the result.
const InWindow = ({ signIn }: { signIn: string }) => (
  <ActionLink href={returnHere(signIn, location.href.split('#')[0]!)} icon={<LogIn {...I} />}>
    Use email and password in this window
  </ActionLink>
);

// The desktop on a cloud host: the system browser signs in, and the desktop loads this page again.
export const DesktopCloudRun = ({ signIn, site }: { signIn: string; site: string }) => {
  const [waiting, setWaiting] = useState(false);
  const [result, setResult] = useState(() => runResultOf(location.hash));
  const onEnd = useCallback(() => setWaiting(false), []);
  if (waiting) return <DesktopWaiting cloud signIn={RUN_PATH} onEnd={onEnd} />;
  const fault = result === 'ended' || result === 'failed';
  const start = () => (setResult(null), setWaiting(true));
  return (
    <>
      <PageText as="h1" title="Sign in to agentage Cloud">
        {cloudText()}
      </PageText>
      {result && <Result result={result} />}
      <div className="so-actions">
        {/* After the click is done: the link must be on the page while the window reads it. */}
        <ActionLink
          main
          data-sign-in
          href={RUN_PATH}
          icon={<ExternalLink {...I} />}
          onClick={() => setTimeout(start)}
        >
          {fault ? 'Try again in your browser' : 'Sign in with your browser'}
        </ActionLink>
        {fault && <InWindow signIn={signIn} />}
        <OtherHost local={false} />
      </div>
      <Terms site={site} />
    </>
  );
};
