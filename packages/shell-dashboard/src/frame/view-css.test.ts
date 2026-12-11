import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PHONE } from '@agentage/shell-core';
import { describe, expect, it } from 'vitest';

const css = ['layout.css', 'frame.css']
  .map((f) => readFileSync(join(__dirname, '../styles', f), 'utf8'))
  .join('\n');

describe('the CSS and the layout source use the same phone width', () => {
  it('every width media query of the frame is the phone line of useAppHost().layout', () => {
    const min = [...css.matchAll(/@media \(min-width: (\d+)px\)/g)].map((m) => Number(m[1]));
    const max = [...css.matchAll(/@media \(max-width: (\d+)px\)/g)].map((m) => Number(m[1]));
    expect(min.length).toBeGreaterThan(0);
    expect(new Set(min)).toEqual(new Set([PHONE]));
    expect(new Set(max)).toEqual(new Set([PHONE - 1]));
  });
});
