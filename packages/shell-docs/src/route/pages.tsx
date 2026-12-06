import { EmptyState } from '@agentage/components/empty-state';
import { CircleSlash, Puzzle } from 'lucide-react';

const I = { className: 'size-5', 'aria-hidden': true } as const;

export const NotFound = ({ path }: { path: string }) => (
  <div className="empty-main" data-page="not-found">
    <EmptyState
      icon={<CircleSlash {...I} />}
      title="Not found"
      description={`No installed app answers ${path}.`}
    />
  </div>
);

export const Removed = ({ title }: { title: string }) => (
  <div className="empty-main" data-page="removed">
    <EmptyState
      icon={<CircleSlash {...I} />}
      title={`${title} was removed`}
      description="Pick another app in the navigation, or install it again."
    />
  </div>
);

export const NoExtensions = () => (
  <div className="empty-main" data-page="empty">
    <EmptyState
      icon={<Puzzle {...I} />}
      title="No extensions"
      description="Install one with: agentage extension install <name>"
    />
  </div>
);
