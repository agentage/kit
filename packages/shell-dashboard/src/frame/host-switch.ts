import type { Discovery } from '@agentage/shell-core';

export interface HostSwitch {
  current: string;
  options: { value: string; label: string; href: string }[];
}

export const titleOf = (host: string) => host.charAt(0).toUpperCase() + host.slice(1);

// `hosts` is the checked list of the session, which only an admin gets. A sibling host is this
// page's host name with its first label swapped; its root, as each host has other apps.
export const hostSwitchOf = (
  doc: Pick<Discovery, 'host' | 'kind'> | null,
  hosts: string[] | undefined,
  href: string
): HostSwitch | null => {
  if (doc?.kind !== 'cloud' || !hosts?.includes(doc.host)) return null;
  const url = new URL(href);
  const [first, ...rest] = url.hostname.split('.');
  if (first !== doc.host || rest.length === 0) return null;
  const port = url.port ? `:${url.port}` : '';
  const hrefOf = (host: string) => `${url.protocol}//${[host, ...rest].join('.')}${port}/`;
  const options = hosts.map((h) => ({ value: h, label: titleOf(h), href: hrefOf(h) }));
  return { current: doc.host, options };
};

// Only the session says if there is a switch, so the name of each cloud host waits for it.
export const switchPending = (doc: Pick<Discovery, 'kind'> | null, settled: boolean) =>
  !settled && doc?.kind === 'cloud';
