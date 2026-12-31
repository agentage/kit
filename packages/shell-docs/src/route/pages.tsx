import { Button } from '@agentage/components/button';
import { EmptyState } from '@agentage/components/empty-state';
import { navigate, plainClick } from '@agentage/shell-core';
import { CircleSlash, Puzzle } from 'lucide-react';
import type { MouseEvent } from 'react';

const I = { className: 'size-5', 'aria-hidden': true } as const;

const toStart = (e: MouseEvent) => {
  if (!plainClick(e)) return;
  e.preventDefault();
  navigate('/');
};

const start = (
  <Button asChild variant="outline">
    <a href="/" onClick={toStart}>
      Go to the start page
    </a>
  </Button>
);

export const NotFound = ({ path }: { path: string }) => (
  <div className="empty-main" data-page="not-found">
    <EmptyState
      icon={<CircleSlash {...I} />}
      title="Not found"
      description={`No installed app answers ${path}.`}
      action={start}
    />
  </div>
);

export const Removed = ({ title }: { title: string }) => (
  <div className="empty-main" data-page="removed">
    <EmptyState
      icon={<CircleSlash {...I} />}
      title={`${title} was removed`}
      description="Open another app, or install it again."
      action={start}
    />
  </div>
);

export const NoExtensions = () => (
  <div className="empty-main" data-page="empty">
    <EmptyState
      icon={<Puzzle {...I} />}
      title="No extensions"
      description="Install one with: agentage extension install <name>"
      action={
        <Button variant="outline" onClick={() => location.reload()}>
          Reload
        </Button>
      }
    />
  </div>
);
