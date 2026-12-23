// @vitest-environment jsdom
import { BadgeCheck, Funnel, GitPullRequest, ListChecks } from 'lucide-react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import { AppIcon } from './app-icon.js';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const svgOf = (el: React.ReactElement) => {
  const host = document.createElement('div');
  act(() => createRoot(host).render(el));
  return host.querySelector('svg')!;
};

describe('AppIcon', () => {
  it('carries the colour and the medium size as attributes for the stylesheet', () => {
    const svg = svgOf(<AppIcon name="store" color="violet" size="md" />);
    expect(svg.getAttribute('data-color')).toBe('violet');
    expect(svg.getAttribute('class')).toContain('md');
  });

  it('keeps the plain size and no colour by default', () => {
    const svg = svgOf(<AppIcon name="store" />);
    expect(svg.hasAttribute('data-color')).toBe(false);
    expect(svg.getAttribute('class')).not.toContain('md');
  });

  it.each([
    ['list-checks', ListChecks],
    ['funnel', Funnel],
    ['git-pull-request', GitPullRequest],
    ['badge-check', BadgeCheck],
  ])('draws the %s icon, not the fallback box', (name, Icon) => {
    const svg = svgOf(<AppIcon name={name} />);
    expect(svg.innerHTML).toBe(svgOf(<Icon />).innerHTML);
    expect(svg.innerHTML).not.toBe(svgOf(<AppIcon name="no-such-name" />).innerHTML);
  });
});
