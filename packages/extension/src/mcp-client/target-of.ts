import { request } from 'node:http';
import { request as requestTls } from 'node:https';
import { isIP } from 'node:net';

// The port of an address: as written, else the default of its scheme.
export const portOf = (address: string): number => {
  const url = new URL(address);
  return Number(url.port) || (url.protocol === 'https:' ? 443 : 80);
};

// The transport and target of an address: node:https for an https upstream, else node:http.
export const targetOf = (address: string) => {
  const url = new URL(address);
  const tls = url.protocol === 'https:';
  const port = portOf(address);
  // An IPv6 hostname comes in brackets; the request option takes it bare.
  const host = url.hostname.replace(/^\[(.*)\]$/, '$1');
  // TLS names the upstream, never the client's Host header; an IP address sends no SNI.
  return { send: tls ? requestTls : request, host, port, servername: isIP(host) ? '' : host };
};
