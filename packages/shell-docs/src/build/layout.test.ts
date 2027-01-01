import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error the build script is plain ESM with no types
import { buildAll, readShellVersion, shellFileOf } from '../../scripts/build.mjs';

const shellFile = shellFileOf as (path: string) => string | null;
let out = '';
beforeAll(async () => {
  out = await (buildAll as (o: string) => Promise<string>)(
    await mkdtemp(join(tmpdir(), 'shell-docs-layout-'))
  );
}, 60_000);
afterAll(() => rm(out, { recursive: true, force: true }));

// L3 bug 1: the daemon serves dist/index.html at / and dist/* at /shell/*.
describe('the dist layout the daemon serves', () => {
  it('every /shell/ URL in index.html (scripts, css, import map) is a file in dist/', () => {
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    const urls = [...html.matchAll(/["'](\/shell\/[^"']+)["']/g)].map((m) => m[1]!);
    expect(urls).toEqual(
      expect.arrayContaining(['/shell/shell.js', '/shell/shell.css', '/shell/vendor/react.js'])
    );
    for (const url of urls) {
      const rel = shellFile(url);
      expect(rel, url).not.toBeNull();
      expect(existsSync(join(out, rel!)), url).toBe(true);
    }
  });

  it('only /shell/ paths map to files', () => {
    expect(shellFile('/shell/vendor/app.js')).toBe('vendor/app.js');
    expect(shellFile('/probe/shell.js')).toBeNull();
  });
});

// The nav foot label is the version of this package (J.4.5 row 1), never a constant or the kit's.
describe('the shell version label', () => {
  it('index.html carries the shell package version, not the kit version', async () => {
    const own = JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8'));
    const html = readFileSync(join(out, 'index.html'), 'utf8');
    expect(html).toContain(`<meta name="agentage-shell" content="${own.version}"`);
    expect(await (readShellVersion as () => Promise<string>)()).toBe(own.version);
  });
});

// Q8: the page holds a session and imports apps by URL; only its own origin and inline scripts may run.
describe('the content security policy of the built page', () => {
  const page = () => readFileSync(join(out, 'index.html'), 'utf8');
  const policy = () =>
    /<meta http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(page())?.[1] ?? '';
  const directive = (name: string) =>
    policy()
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .find(([n]) => n === name)
      ?.slice(1) ?? [];

  it('comes in <head> before any script or stylesheet', () => {
    const head = page().split('<head>')[1] ?? '';
    expect(head.indexOf('Content-Security-Policy')).toBeGreaterThan(-1);
    expect(head.indexOf('Content-Security-Policy')).toBeLessThan(head.indexOf('<script'));
    expect(head.indexOf('Content-Security-Policy')).toBeLessThan(head.indexOf('<link'));
  });

  it('the script that recovers from a refused file runs before the files it watches', () => {
    const at = page().indexOf('shell-failed');
    expect(at).toBeGreaterThan(-1);
    expect(at).toBeLessThan(page().indexOf('<link rel="stylesheet"'));
  });

  it('allows the sha256 of each inline script and no unsafe source', () => {
    const inline = [...page().matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)];
    expect(inline.length).toBeGreaterThan(0);
    for (const [, body] of inline) {
      const hash = createHash('sha256').update(body!, 'utf8').digest('base64');
      expect(directive('script-src')).toContain(`'sha256-${hash}'`);
    }
    expect(policy()).not.toMatch(/unsafe-(inline|eval)/);
  });

  it('limits every source to the page origin', () => {
    expect(directive('default-src')).toEqual(["'self'"]);
    expect(directive('connect-src')).toEqual(["'self'"]);
    expect(directive('object-src')).toEqual(["'none'"]);
    expect(directive('base-uri')).toEqual(["'self'"]);
    expect(directive('form-action')).toEqual(["'self'"]);
  });
});

// A page with no section links, and a page longer than the window (seen in a real browser).
describe('the frame styles', () => {
  const css = () => readFileSync(join(out, 'shell.css'), 'utf8').replace(/\s+/g, '');

  it('the search, the first item of the right group, sits at the right edge', () => {
    expect(css()).toMatch(/\.docs-search\{[^}]*margin-left:auto/);
  });

  it('the navbar column holds the border for the whole body; the navbar sticks and scrolls', () => {
    const rule = (sel: string) =>
      new RegExp(`${sel.replace('.', '\\.')}\\{([^}]*)\\}`).exec(css())?.[1] ?? '';
    expect(rule('.docs-navcol')).toContain('align-self:stretch');
    expect(rule('.docs-navcol')).toContain('border-right:');
    expect(rule('.docs-nav')).toContain('position:sticky');
    expect(rule('.docs-nav')).toContain('overflow-y:auto');
  });

  it('the menu button is centred in the 56 px row and is a 40 px tap target', () => {
    const body = (sel: string) =>
      [...css().matchAll(new RegExp(`${sel}\\{([^}]*)\\}`, 'g'))].map((m) => m[1]).join(';');
    expect(body('\\.docs-menu')).toContain('align-items:center');
    expect(body('\\.docs-menu')).toContain('display:inline-flex');
    const button = body('\\.docs-menubutton');
    expect(button).toContain('width:40px');
    expect(button).toContain('height:40px');
    expect(button).toMatch(/margin:0-6px/);
  });
});

// The narrow layout is the cascade around the navbar of the frame: it carries
// .flex, .h-screen and .w-full, an app sheet can carry them too, and Tailwind v4 puts the
// utilities in the last layer, so the drawer rules can only win outside every layer. This
// reads the layers, the media queries and the specificity from the built sheet and resolves
// which declaration wins for the navbar element at 800 px (a regression here kept the navbar
// on under 1024 px and squeezed the article to width 0).
describe('the narrow layout wins the cascade at 800 px', () => {
  interface Rule {
    selector: string;
    body: string;
    layer: string | null;
    media: string | null;
    order: number;
  }

  // A small reader for the minified sheet: it walks the text, tracks the open layer and
  // media contexts, and records every style rule with its layer, media and source order.
  const parse = (css: string): { rules: Rule[]; layers: string[] } => {
    const rules: Rule[] = [];
    const layers: string[] = [];
    const stack: { layer: string | null; media: string | null }[] = [];
    const top = (k: 'layer' | 'media'): string | null =>
      [...stack].reverse().find((c) => c[k] !== null)?.[k] ?? null;
    let sel = '';
    let rule: { selector: string; body: string; depth: number } | null = null;
    let order = 0;
    for (let i = 0; i < css.length; i++) {
      const c = css[i]!;
      if (c === '"' || c === "'") {
        const q = c;
        for (i++; i < css.length && css[i] !== q; i++) if (css[i] === '\\') i++;
        continue;
      }
      if (rule) {
        if (c === '{') rule.depth++;
        if (c === '}') {
          rule.depth--;
          if (rule.depth === 0) {
            rules.push({
              selector: rule.selector,
              body: rule.body,
              layer: top('layer'),
              media: top('media'),
              order: order++,
            });
            rule = null;
            sel = '';
            continue;
          }
        }
        rule.body += c;
        continue;
      }
      if (c === '{') {
        const head = sel.trim();
        sel = '';
        if (head.startsWith('@layer')) {
          const name = head.slice('@layer'.length).trim();
          if (!layers.includes(name)) layers.push(name);
          stack.push({ layer: name, media: top('media') });
        } else if (head.startsWith('@media')) {
          stack.push({ layer: top('layer'), media: head.slice('@media'.length).trim() });
        } else if (head.startsWith('@')) {
          stack.push({ layer: top('layer'), media: top('media') });
        } else {
          rule = { selector: head, body: '', depth: 1 };
        }
        continue;
      }
      if (c === '}') {
        stack.pop();
        continue;
      }
      if (c === ';') sel = '';
      else sel += c;
    }
    return { rules, layers };
  };

  const sheet = () =>
    parse(readFileSync(join(out, 'shell.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''));

  // The navbar of the frame: the classes the navbar carries, under the .docs root (which
  // holds nav-open while the drawer is open). Two levels is the whole ancestor chain.
  const NAV = ['docs-nav', 'flex', 'h-screen', 'flex-col', 'border-r', 'w-full'];
  const matches = (selector: string, open: boolean): boolean =>
    selector.split(',').some((alt) => matchOne(alt, open));

  const matchOne = (selector: string, open: boolean): boolean => {
    const compounds = selector.split(/[\s>]+/).filter(Boolean);
    if (compounds.length > 2) return false;
    // Distance 0 from the navbar is the navbar itself, distance 1 the .docs root.
    const els = [NAV, open ? ['docs', 'nav-open'] : ['docs']];
    return compounds.every((compound, i) => {
      const el = els[compounds.length - 1 - i];
      if (!el) return false;
      const clean = compound.replace(/:has\([^()]*\)/g, '');
      for (const m of clean.matchAll(/:not\(([^()]*)\)/g))
        if ((m[1] ?? '').split('.').some((c) => c && el.includes(c))) return false;
      return clean
        .replace(/:not\([^()]*\)/g, '')
        .split('.')
        .every((c) => !c || el.includes(c));
    });
  };

  const specificity = (selector: string, open: boolean): number =>
    Math.max(
      ...selector
        .split(',')
        .map((alt) =>
          matchOne(alt, open)
            ? (alt.match(/\./g) ?? []).length + (alt.match(/:not\(/g) ?? []).length
            : 0
        )
    );

  // The cascade for normal declarations: outside every layer first, then the later layer,
  // then specificity, then source order. A layer never beats a later layer or the unlayered.
  const winner = (rules: Rule[], layers: string[], prop: string, open: boolean): string | null => {
    const candidates = rules.filter(
      (r) =>
        (r.media === null || r.media.includes('(max-width:1023px)')) &&
        matches(r.selector, open) &&
        new RegExp(`(?:^|;)${prop}:`).exec(r.body)
    );
    candidates.sort(
      (a, b) =>
        (a.layer === null ? 0 : 1) - (b.layer === null ? 0 : 1) ||
        (b.layer === null ? 0 : layers.indexOf(b.layer)) -
          (a.layer === null ? 0 : layers.indexOf(a.layer)) ||
        specificity(b.selector, open) - specificity(a.selector, open) ||
        b.order - a.order
    );
    return candidates[0]
      ? (new RegExp(`(?:^|;)${prop}:([^;]+)`).exec(candidates[0].body)?.[1] ?? null)
      : null;
  };

  it('the utilities of the navbar lose to the drawer rules, with the drawer closed and open', () => {
    const { rules, layers } = sheet();
    // The premise: the utilities layer is the last one and carries the navbar classes,
    // so no rule inside a layer can beat them for the navbar element.
    expect(layers.indexOf('utilities')).toBeGreaterThan(layers.indexOf('components'));
    for (const [selector, prop, value] of [
      ['.flex', 'display', 'flex'],
      ['.h-screen', 'height', '100vh'],
      ['.w-full', 'width', '100%'],
    ]) {
      const r = rules.find((x) => x.layer === 'utilities' && x.selector === selector);
      expect(r?.body, selector).toContain(`${prop}:${value}`);
    }
    // The hiding rule sits outside every layer, so .flex cannot keep the navbar on.
    expect(winner(rules, layers, 'display', false), 'display closed').toBe('none');
    expect(
      rules.filter((r) => matches(r.selector, false) && r.body.includes('display:none'))
    ).toEqual([expect.objectContaining({ layer: null })]);
    // Open: the drawer box under the top bar, above the scrim, its width over .w-full.
    expect(winner(rules, layers, 'position', true), 'position open').toBe('fixed');
    expect(winner(rules, layers, 'left', true), 'left open').toBe('0');
    expect(winner(rules, layers, 'top', true), 'top open').toBe('var(--head-h)');
    expect(winner(rules, layers, 'bottom', true), 'bottom open').toBe('0');
    expect(winner(rules, layers, 'height', true), 'height open').toBe('auto');
    expect(winner(rules, layers, 'width', true), 'width open').toBe('min(320px,86vw)');
    expect(winner(rules, layers, 'z-index', true), 'z-index open').toBe('40');
    // The drawer keeps its own scroll from the wide navbar rule, and the wide layout keeps
    // its sticky column in the components layer (no change at 1024 px and more).
    expect(
      rules.find((r) => r.selector === '.docs-nav' && r.layer === 'components')?.body
    ).toContain('overflow-y:auto');
    expect(
      rules.find((r) => r.selector === '.docs-nav' && r.layer === 'components')?.body
    ).toContain('position:sticky');
  });
  // A utility on a heading (scroll-mt-*) sits in the utilities layer: the jump rule must be unlayered.
  it('the outline jump rule sits outside every layer, so a utility class cannot beat it', () => {
    const { rules, layers } = sheet();
    expect(layers.indexOf('utilities')).toBeGreaterThan(layers.indexOf('components'));
    const jump = rules.filter(
      (r) => r.selector === '.docs-main [id]' && /scroll-margin-top:/.test(r.body)
    );
    expect(jump).toEqual([
      expect.objectContaining({
        layer: null,
        media: null,
        body: expect.stringContaining('--head-h'),
      }),
    ]);
  });

  it('up to 640 px the top bar actions and the Kbd hint hide and the drawer rows for links show', () => {
    const { rules } = sheet();
    const own = rules.filter((r) => r.selector === '.docs-nav-links');
    expect(own.find((r) => r.media === null)?.body).toContain('display:none');
    expect(own.find((r) => r.media === '(max-width:640px)')?.body).toContain('display:flex');
    expect(own.every((r) => r.layer === null)).toBe(true);
    const empty = rules.find(
      (r) => r.selector === '.docs.nav-open .docs-nav.empty:has(.docs-nav-links)'
    );
    expect(empty).toEqual(
      expect.objectContaining({
        layer: null,
        media: '(max-width:640px)',
        body: expect.stringContaining('display:block'),
      })
    );
    const scrim = rules.find(
      (r) => r.selector.endsWith('.docs-scrim') && r.selector.includes('.empty')
    );
    expect(scrim).toEqual(
      expect.objectContaining({ layer: null, media: '(min-width:641px) and (max-width:1023px)' })
    );
    const hide = rules.find((r) => r.selector === '.docs-actions,.docs-search kbd');
    expect(hide).toEqual(expect.objectContaining({ layer: null, media: '(max-width:640px)' }));
  });
});
