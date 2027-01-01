import { ExternalLink } from 'lucide-react';
import { useEffect, useState, type MouseEvent } from 'react';
import { knowsRun } from './desktop-run.js';
import { ActionButton, ActionLink, PageText } from './page-parts.js';

// The cli gives up on the browser after this time.
const RUN_MINUTES = 5;
// The browser drops a second tab that comes too soon after the first.
const PAUSE_MS = 1000;

interface Props {
  // The sign-in path of the host, which the desktop catches.
  signIn: string;
  // There "Open it again" keeps the run and its time, and the desktop ends it with a new load.
  cloud?: boolean;
  onEnd: () => void;
}

const OpenAgain = ({ signIn, onAgain }: { signIn: string; onAgain: () => void }) => {
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (!paused) return undefined;
    const timer = setTimeout(() => setPaused(false), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [paused]);
  const onClick = (e: MouseEvent) => {
    if (paused) return e.preventDefault();
    setPaused(true);
    onAgain();
  };
  return (
    <ActionLink
      href={`${signIn}?do=again`}
      aria-disabled={paused}
      onClick={onClick}
      icon={<ExternalLink className="i" aria-hidden="true" />}
    >
      Open it again
    </ActionLink>
  );
};

const focusMain = () => document.querySelector<HTMLElement>('#main')?.focus();

// The system browser has the sign-in page now; the session feed (on a cloud host the desktop) ends
// this page when the user is in.
export const DesktopWaiting = ({ signIn, cloud, onEnd }: Props) => {
  const [run, setRun] = useState(1);
  // The clicked link leaves the page at both changes, and the focus with it.
  useEffect(() => (focusMain(), focusMain), []);
  useEffect(() => {
    if (cloud) return undefined;
    const timer = setTimeout(onEnd, RUN_MINUTES * 60_000);
    return () => clearTimeout(timer);
  }, [cloud, onEnd, run]);
  return (
    <>
      <PageText as="h1" title="Finish in your browser">
        We opened the sign-in page in your browser. This window continues by itself when you are
        done.
      </PageText>
      <div className="so-status" role="status">
        <span className="so-dot" aria-hidden="true" />
        Waiting for your sign-in
      </div>
      {knowsRun(navigator.userAgent) ? (
        <div className="so-pair">
          <OpenAgain signIn={signIn} onAgain={() => setRun((n) => n + 1)} />
          <ActionLink href={`${signIn}?do=cancel`} onClick={() => setTimeout(onEnd)}>
            Cancel
          </ActionLink>
        </div>
      ) : (
        <ActionButton onClick={onEnd}>Back</ActionButton>
      )}
      <p className="so-note">The request ends after {RUN_MINUTES} minutes.</p>
    </>
  );
};
