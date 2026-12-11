import { Button } from '@agentage/components/button';
import { EmptyState } from '@agentage/components/empty-state';
import { Puzzle } from 'lucide-react';
import { DOCS } from './links.js';

// The shell's own home with no extension: one way forward, one way to learn.
export const NoExtensions = ({ onNavigate }: { onNavigate: (href: string) => void }) => (
  <div className="empty-main" data-page="welcome" data-shell-area="welcome">
    <EmptyState
      icon={<Puzzle className="i" aria-hidden="true" />}
      title="Welcome to agentage"
      description="No extensions are installed. Extensions add the apps you use here."
      action={
        <div className="empty-actions">
          <Button onClick={() => onNavigate('/market')}>Open extensions market</Button>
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
