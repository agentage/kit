import { Badge } from '@agentage/components/badge';
import type { Discovery } from '@agentage/shell-core';

// The host id as a title ("admin" is "Admin"); none on the daemon, which names itself `local`.
export const hostTitleOf = (doc: Pick<Discovery, 'host' | 'kind'> | null): string | null => {
  if (!doc?.host || doc.kind === 'local' || doc.host === 'local') return null;
  return doc.host.charAt(0).toUpperCase() + doc.host.slice(1);
};

// Right of the logo, so a person sees at once which host this page is on.
export const HostTitle = ({ title }: { title?: string | null }) =>
  title ? (
    <Badge variant="secondary" className="htitle min-w-0" title={title}>
      <span className="truncate">{title}</span>
    </Badge>
  ) : null;
