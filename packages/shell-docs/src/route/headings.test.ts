// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { headingsOf } from './headings.js';

const root = (html: string) => {
  const el = document.createElement('div');
  el.innerHTML = html;
  return el;
};

describe('headingsOf', () => {
  it('a section id names its first heading only; an own id names its heading', () => {
    const el = root(
      '<section id="a"><h2>A</h2><h3>B</h3><h3 id="c">C</h3></section><h2 id="d">D</h2>'
    );
    expect(headingsOf(el).map((h) => [h.id, h.label])).toEqual([
      ['a', 'A'],
      ['c', 'C'],
      ['d', 'D'],
    ]);
  });

  it('a section id is used once, also when the first heading has an id; a nested heading finds its section', () => {
    const el = root(
      '<section id="i"><h2 id="q">Q</h2><h3>R</h3></section><section id="j"><header><h2>J</h2></header></section>'
    );
    expect(headingsOf(el).map((h) => h.id)).toEqual(['q', 'j']);
  });

  it('leaves out a heading that is not drawn', () => {
    const el = root('<h2 id="a">A</h2><h2 id="b">B</h2>');
    const hidden = el.querySelector('#b') as HTMLElement;
    hidden.checkVisibility = () => false;
    expect(headingsOf(el).map((h) => h.id)).toEqual(['a']);
  });
});

describe('the jump target', () => {
  it('keeps the heading below the sticky header', () => {
    const css = readFileSync(join(import.meta.dirname, '../styles/docs.css'), 'utf8');
    expect(css).toMatch(/\.docs-main \[id\] \{\s*scroll-margin-top: calc\(var\(--head-h\)/);
  });
});
