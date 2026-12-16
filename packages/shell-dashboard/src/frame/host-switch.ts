import type { Discovery } from '@agentage/shell-core';

// The hosts an admin switches between; no host document names its siblings yet.
const HOSTS = ['platform', 'admin'];
// The role of the admin host gate (its `access.role`).
const ADMIN = 'admin';

export interface HostSwitch {
  current: string;
  options: { value: string; label: string; href: string }[];
}

const titleOf = (host: string) => host.charAt(0).toUpperCase() + host.slice(1);

// The sibling host is this page's host name with its first label swapped; its root, as the two
// hosts have other apps. Null unless an admin is on one of the two cloud hosts.
export const hostSwitchOf = (
  doc: Pick<Discovery, 'host' | 'kind'> | null,
  role: string | undefined,
  href: string
): HostSwitch | null => {
  if (role !== ADMIN || doc?.kind !== 'cloud' || !HOSTS.includes(doc.host)) return null;
  const url = new URL(href);
  const [first, ...rest] = url.hostname.split('.');
  if (first !== doc.host || rest.length === 0) return null;
  const port = url.port ? `:${url.port}` : '';
  const hrefOf = (host: string) => `${url.protocol}//${[host, ...rest].join('.')}${port}/`;
  const options = HOSTS.map((h) => ({ value: h, label: titleOf(h), href: hrefOf(h) }));
  return { current: doc.host, options };
};

// The switch waits for the session on the two hosts, so the name does not change its box later.
export const switchPending = (doc: Pick<Discovery, 'host' | 'kind'> | null, settled: boolean) =>
  !settled && doc?.kind === 'cloud' && HOSTS.includes(doc.host);
