// The page for a shell whose files did not arrive: the look of `.sp-page`, with no file of the shell.
export const FAILED_HTML = `<main id="shell-failed" data-page="not-loaded"><div>
<h1>This page did not load</h1>
<p>Some files of this page did not arrive.</p>
<nav><button type="button">Try again</button><a href="/">Go to the start page</a></nav>
</div></main>`;

// It also hides a shell that has no styles. The values are those of the components tokens.
export const FAILED_CSS = `
:root { color-scheme: dark; background: oklch(0.085 0.013 277); }
body { background: none; }
body > * { display: none !important; }
body > #shell-failed {
  position: fixed; inset: 0; box-sizing: border-box; padding: 40px 24px 96px; overflow: auto;
  display: flex !important; color: oklch(0.97 0.003 277);
  font: 15px/1.55 system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
}
#shell-failed::before {
  content: ''; position: absolute; inset: 0 0 auto; height: 40px; -webkit-app-region: drag;
}
#shell-failed div { width: 100%; max-width: 460px; margin: auto; }
#shell-failed h1 {
  margin: 0 0 12px; font-size: 28px; line-height: 1.18; font-weight: 600; letter-spacing: -0.022em;
}
#shell-failed p { margin: 0 0 24px; color: #adb0b6; }
#shell-failed nav { display: flex; flex-wrap: wrap; gap: 8px; }
#shell-failed :is(a, button) {
  box-sizing: border-box; min-height: 44px; padding: 11px 16px; border: 1px solid #2b2e3a;
  border-radius: 8px; background: oklch(0.17 0.018 277); color: inherit; font: inherit;
  font-size: 14px; line-height: 20px; font-weight: 500; text-decoration: none; cursor: pointer;
  -webkit-app-region: no-drag;
}
#shell-failed button {
  border-color: transparent; background: oklch(0.78 0.155 72); color: oklch(0.085 0.013 277);
  font-weight: 600;
}
#shell-failed a:hover { background: oklch(0.28 0.022 277); }
#shell-failed button:hover { background: oklch(0.83 0.15 72); }
#shell-failed :is(a, button):focus-visible { outline: 2px solid oklch(0.78 0.155 72); outline-offset: 2px; }
`;
