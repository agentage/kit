import { Button } from '@agentage/components/button';
import { CopyButton } from '@agentage/components/copy-button';
import { EmptyState } from '@agentage/components/empty-state';
import { Puzzle } from 'lucide-react';
import { DOCS } from './links.js';

// The first extension to install: the market lists and installs the others.
export const FIRST_INSTALL = 'agentage extension install market';

// The shell's own home with no extension: the install command, and one way to learn.
export const NoExtensions = () => (
  <div className="empty-main" data-page="welcome">
    <EmptyState
      icon={<Puzzle className="i" aria-hidden="true" />}
      title="Welcome to agentage"
      description="No extensions are installed. Extensions add the apps you use here. Run this command on the host to install the first one, then reload."
      action={
        <div className="empty-stack">
          <div className="empty-actions">
            <code className="mono sel">{FIRST_INSTALL}</code>
            <CopyButton text={FIRST_INSTALL} label="Copy install command" variant="outline" />
          </div>
          <Button variant="outline" asChild>
            <a href={DOCS} target="_blank" rel="noopener noreferrer">
              Learn how to build an extension
              <span className="sr-only">, opens in a new window</span>
            </a>
          </Button>
        </div>
      }
    />
  </div>
);
