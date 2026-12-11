import type { HostKind } from '@agentage/app';
import { Button } from '@agentage/components/button';
import { LogIn } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { HOST_LABEL } from './host-state.js';
import { Logo } from './logo.js';

interface Props {
  // The session's `signIn`, already through `safeSignIn`; none when the host sent no usable link.
  href?: string;
  // The session's host kind; null when unknown.
  kind: HostKind | null;
  // The session could not be read.
  failed: boolean;
  origin: string;
}

const hostLine = (kind: HostKind | null, origin: string) =>
  kind ? `${HOST_LABEL[kind]} host, ${origin}` : origin;

// The shell's sign-in page: it shows whenever the session has no user, with no extension needed.
export const SignInScreen = ({ href, kind, failed, origin }: Props) => {
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => card.current?.querySelector<HTMLElement>('a, button')?.focus(), []);
  const error = failed
    ? 'The session could not be read.'
    : !href
      ? 'This host sent no sign-in link.'
      : null;
  return (
    <div className="empty-main" data-page="sign-in">
      <div className="signin-card" ref={card}>
        <Logo />
        <p className="signin-name">agentage</p>
        <p className="muted">Sign in to use agentage on this host</p>
        {href && !error ? (
          <Button asChild>
            <a href={href}>
              <LogIn className="i" aria-hidden="true" />
              Sign in
            </a>
          </Button>
        ) : (
          <Button onClick={() => location.reload()}>Try again</Button>
        )}
        {error && (
          <p className="signin-error" role="alert">
            {error}
          </p>
        )}
        <p className="muted small">{hostLine(kind, origin)}</p>
      </div>
    </div>
  );
};
