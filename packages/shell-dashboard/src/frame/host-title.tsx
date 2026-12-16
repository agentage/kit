import { Badge } from '@agentage/components/badge';
import { Select } from '@agentage/components/select';
import type { Discovery } from '@agentage/shell-core';
import { hostSwitchOf, switchPending, type HostSwitch } from './host-switch.js';

// The host id as a title ("admin" is "Admin"); none on the daemon, which names itself `local`.
export const hostTitleOf = (doc: Pick<Discovery, 'host' | 'kind'> | null): string | null => {
  if (!doc?.host || doc.kind === 'local' || doc.host === 'local') return null;
  return doc.host.charAt(0).toUpperCase() + doc.host.slice(1);
};

export interface HostName {
  title: string;
  // An admin on the platform or admin host: a select of the two in place of the badge.
  swap?: HostSwitch | null;
  // Until the session settles the badge keeps its box but is not shown.
  pending?: boolean;
}

export const hostNameOf = (
  doc: Pick<Discovery, 'host' | 'kind'> | null,
  session: { user?: { role?: string } | null } | null,
  href: string
): HostName | null => {
  const title = hostTitleOf(doc);
  if (!title) return null;
  const swap = hostSwitchOf(doc, session?.user?.role ?? undefined, href);
  return { title, swap, pending: switchPending(doc, !!session) };
};

const go = (href: string) => window.location.assign(href);

const SwitchSelect = ({ swap }: { swap: HostSwitch }) => (
  <Select
    aria-label="Switch view"
    size="sm"
    options={swap.options}
    value={swap.current}
    onValueChange={(v) => {
      const to = swap.options.find((o) => o.value === v && v !== swap.current);
      if (to) go(to.href);
    }}
    className="hswitch w-28 min-w-0 shrink font-normal"
  />
);

// Right of the logo, so a person sees at once which host this page is on.
export const HostTitle = ({ name }: { name?: HostName | null }) => {
  if (!name) return null;
  if (name.swap) return <SwitchSelect swap={name.swap} />;
  return (
    <Badge
      variant="secondary"
      className="htitle min-w-0"
      title={name.title}
      style={name.pending ? { visibility: 'hidden' } : undefined}
      aria-hidden={name.pending || undefined}
    >
      <span className="truncate">{name.title}</span>
    </Badge>
  );
};
