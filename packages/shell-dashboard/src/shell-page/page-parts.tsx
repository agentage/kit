import { Button } from '@agentage/components/button';
import { CopyButton } from '@agentage/components/copy-button';
import { Cloud, Monitor } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { HOST_LABEL, pickHost } from '../frame/host-state.js';

// The heading and the text of a page that the shell fills itself.
export const PageText = ({
  as: Heading,
  title,
  children,
}: {
  as: 'h1' | 'h2';
  title: string;
  children: ReactNode;
}) => (
  <div className="sp-text">
    <Heading>{title}</Heading>
    <p>{children}</p>
  </div>
);

interface ActionProps {
  icon?: ReactNode;
  // The one amber action of the page.
  main?: boolean;
  children: ReactNode;
}

const lookOf = (main?: boolean) =>
  ({ variant: main ? 'default' : 'outline', className: main ? 'sp-btn main' : 'sp-btn' }) as const;

export const ActionLink = ({
  icon,
  main,
  children,
  ...link
}: ActionProps & Omit<ComponentProps<'a'>, 'className'>) => (
  <Button asChild {...lookOf(main)}>
    <a {...link}>
      {icon}
      {children}
    </a>
  </Button>
);

export const ActionButton = ({
  icon,
  main,
  children,
  onClick,
}: ActionProps & { onClick: () => void }) => (
  <Button {...lookOf(main)} onClick={onClick}>
    {icon}
    {children}
  </Button>
);

// A link that leaves the shell for the main site.
export const OutLink = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer">
    {children}
    <span className="sr-only">, opens in a new window</span>
  </a>
);

// A command to run in a terminal, with a copy button.
export const CommandLine = ({ command }: { command: string }) => (
  <div className="sp-cmd">
    <code className="mono sel">{command}</code>
    <CopyButton iconOnly text={command} label="Copy the command" title="Copy the command" />
  </div>
);

export const cloudText = () => `Use the apps on ${location.host} with your agentage account.`;

export const Terms = ({ site }: { site: string }) => (
  <p className="so-note">
    Your first sign-in creates an account. By continuing you agree to the{' '}
    <OutLink href={`${site}/terms`}>Terms</OutLink> and the{' '}
    <OutLink href={`${site}/privacy`}>Privacy Policy</OutLink>.
  </p>
);

export const OtherHost = ({ local }: { local: boolean }) => {
  const other = local ? 'cloud' : 'local';
  return (
    <ActionButton
      icon={
        local ? (
          <Cloud className="i" aria-hidden="true" />
        ) : (
          <Monitor className="i" aria-hidden="true" />
        )
      }
      onClick={() => pickHost(other)}
    >
      Use {HOST_LABEL[other]} in this window
    </ActionButton>
  );
};
