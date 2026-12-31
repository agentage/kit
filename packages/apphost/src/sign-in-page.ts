import { type RequestHandler } from 'express';

// The shell's Sign in link on the daemon: one fixed same-origin path, never a URL of another origin.
export const LOCAL_SIGN_IN = '/shell/sign-in';

// The brand mark of the shell (packages/shell-dashboard/src/frame/logo.tsx).
const MARK =
  'M143.8 33.7a13.2 13.2 0 00-23.6 0l-92.4 184.8a13.2 13.2 0 0015.4 18.6l66-18.9a13.2 13.2 0 009.5-12.7v-60.3a13.2 13.2 0 1126.4 0v60.3a13.2 13.2 0 009.6 12.7l66 18.9a13.2 13.2 0 0015.4-18.6l-92.3-184.8z';

// The colours are the dark tokens of @agentage/components: this page loads no other file.
const STYLE = `
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body {
    margin: 0; min-height: 100vh; padding: 24px clamp(20px, 3vw, 32px);
    display: flex; flex-direction: column; justify-content: space-between; gap: 40px;
    position: relative; overflow-x: hidden; background: #020204; color: #f4f5f7;
    font: 15px/1.55 system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
  }
  header, main, footer { position: relative; }
  header { display: flex; align-items: center; gap: 10px; min-height: 28px; font-weight: 600; }
  header span {
    padding: 0 7px; border: 1px solid #2b2e3a; border-radius: 6px;
    font-size: 12px; line-height: 20px; font-weight: 400;
  }
  main { width: 100%; max-width: 360px; margin: 0 auto; }
  h1 {
    margin: 0 0 12px; font-size: 34px; line-height: 1.12; font-weight: 600;
    letter-spacing: -0.025em; text-wrap: balance;
  }
  p { margin: 0; color: #adb0b6; }
  pre {
    margin: 24px 0; min-height: 44px; padding: 10px 14px; border: 1px solid #2b2e3a;
    border-radius: 8px; background: #0d0f17; white-space: pre-wrap; user-select: all;
  }
  code { font: 14px/22px ui-monospace, SFMono-Regular, 'SF Mono', Menlo, Consolas, monospace; }
  .note, footer { font-size: 13px; line-height: 1.5; color: #868c94; }
  a { color: #adb0b6; }
  a:hover { color: #f4f5f7; }
  a:focus-visible { outline: 2px solid #f3a52b; outline-offset: 2px; }
  .back {
    display: flex; align-items: center; justify-content: center; min-height: 44px; margin-top: 24px;
    border: 1px solid #2b2e3a; border-radius: 8px; background: #0d0f17; color: #f4f5f7;
    font-size: 14px; font-weight: 500; text-decoration: none;
  }
  footer a { text-decoration: none; }
  .shape { position: fixed; right: -16%; bottom: -36%; width: min(760px, 120%); fill: #0d0f17; }
`;

const PAGE = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Sign in - agentage</title>
<style>${STYLE}</style>
<svg class="shape" viewBox="26 26 212 214" aria-hidden="true"><path d="${MARK}"/></svg>
<header>
  <svg width="24" height="24" viewBox="48 48 416 416" aria-hidden="true">
    <rect x="48" y="48" width="416" height="416" rx="83" fill="#f3a52b"/>
    <path transform="translate(73.7,73.7) scale(1.3812)" d="${MARK}"/>
  </svg>
  agentage <span>Local</span>
</header>
<main>
  <h1>Sign in from a terminal</h1>
  <p>This page runs on your computer. Run this command, then finish in the browser tab that opens.</p>
  <pre><code>agentage setup</code></pre>
  <p class="note">The dashboard shows your account a few seconds after you sign in.</p>
  <a class="back" href="/">Back to the dashboard</a>
</main>
<footer><a href="https://agentage.io/docs">Documentation</a></footer>
</html>
`;

// A browser cannot start the cli: the page says how to sign in. The desktop catches the link first.
export const signInPage: RequestHandler = (_req, res) => {
  res
    .status(200)
    .set({
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
      'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
    })
    .send(PAGE);
};
