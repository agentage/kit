import { CopyButton } from '@agentage/components/copy-button';
import { EmptyState } from '@agentage/components/empty-state';
import { CircleSlash, Puzzle } from 'lucide-react';
export { NoExtensions } from '../frame/no-extensions.js';

const I = { className: 'i', 'aria-hidden': true } as const;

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
      description="Pick another app in the nav, or install it again."
    />
  </div>
);

export const NotInstalled = ({ id, label }: { id: string; label: string }) => {
  const command = `agentage extension install ${id}`;
  return (
    <div className="empty-main" data-page="not-installed">
      <EmptyState
        icon={<Puzzle {...I} />}
        title={`${label} is not installed`}
        description="It comes from the extension below. Install it, then reload."
        action={
          <div className="empty-actions">
            <code className="mono sel">{command}</code>
            <CopyButton text={command} label="Copy install command" variant="outline" />
          </div>
        }
      />
    </div>
  );
};
