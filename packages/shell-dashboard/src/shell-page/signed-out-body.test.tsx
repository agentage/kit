// @vitest-environment jsdom
import type { SessionAccess } from '@agentage/shell-core';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SignedOutBody } from './signed-out-body.js';

type Access = Partial<SessionAccess>;

const AUTH = 'https://auth.example.test';
const cloud: Access = { kind: 'cloud', signIn: `${AUTH}/sign-in?next=x` };
const local: Access = { kind: 'local', signIn: '/shell/sign-in' };
const providers: SessionAccess['providers'] = [
  { id: 'google', href: `${AUTH}/g` },
  { id: 'github', href: `${AUTH}/h` },
];

const render = (access: Access, platform: 'desktop' | 'web' = 'web') => {
  const session = { user: null, host: { kind: access.kind } };
  const desktop = platform === 'desktop';
  const all = { session, ...access } as SessionAccess;
  return renderToStaticMarkup(
    <SignedOutBody access={all} desktop={desktop} site="https://example.test" />
  );
};
const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
const mainLink = (html: string) => /<a[^>]*data-sign-in[^>]*>/.exec(html)?.[0] ?? null;

describe('the signed-out page', () => {
  it('a cloud host with providers: their links in order, then email, then the terms', () => {
    const html = render({ ...cloud, providers });
    expect(hrefs(html)).toEqual([
      `${AUTH}/g`,
      `${AUTH}/h`,
      cloud.signIn,
      'https://example.test/terms',
      'https://example.test/privacy',
    ]);
    expect(mainLink(html)).toContain(`href="${cloud.signIn}"`);
    for (const text of ['Continue with Google', 'Continue with GitHub', 'Continue with email'])
      expect(html).toContain(text);
    expect(html).toContain(location.host);
  });

  it('a cloud host without providers: one Continue link', () => {
    const html = render(cloud);
    expect(mainLink(html)).toContain(`href="${cloud.signIn}"`);
    expect(html).toContain('Continue</a>');
    expect(html).not.toContain('Continue with');
  });

  it('a local host in a browser gives the command and no sign-in link', () => {
    const html = render(local);
    expect(html).toContain('agentage setup');
    expect(html).toContain('aria-label="Copy the command"');
    expect(mainLink(html)).toBeNull();
  });

  it('the desktop on the local host: the exact link that the desktop catches', () => {
    const html = render(local, 'desktop');
    expect(mainLink(html)).toContain('href="/shell/sign-in"');
    expect(html).toContain('Use Cloud in this window');
  });

  it('the desktop on a cloud host shows no provider link: it would leave the window', () => {
    const html = render({ ...cloud, providers }, 'desktop');
    expect(mainLink(html)).toContain(`href="${cloud.signIn}"`);
    expect(html).not.toContain('Continue with');
    expect(html).toContain('Use Local in this window');
  });

  it.each([
    ['a failed session', { ...local, session: null }, 'sent no session'],
    ['no link on a cloud host', { ...cloud, signIn: undefined }, 'sent no sign-in link'],
    ['no link on a local host', { ...local, signIn: undefined }, 'Run agentage setup'],
  ])('%s: an alert, Try again and the way out, no sign-in link', (_, access, text) => {
    for (const platform of ['web', 'desktop'] as const) {
      const html = render(access as Access, platform);
      expect(html).toContain('role="alert"');
      expect(html).toContain(text);
      expect(html).toContain('Try again');
      expect(mainLink(html)).toBeNull();
      expect(hrefs(html)).toEqual(platform === 'web' ? ['https://example.test'] : []);
      const other = access.kind === 'local' ? 'Cloud' : 'Local';
      expect(html.includes(`Use ${other} in this window`)).toBe(platform === 'desktop');
    }
  });

  it('has one h1 on each page', () => {
    for (const access of [cloud, local, { ...local, session: null }, { ...cloud, providers }])
      for (const platform of ['web', 'desktop'] as const)
        expect(render(access, platform).match(/<h1/g)).toHaveLength(1);
  });
});
