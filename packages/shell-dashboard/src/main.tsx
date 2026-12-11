import { createRoot } from 'react-dom/client';
import { shellVersion, type ShellDeps } from '@agentage/shell-core';
import { demoExtras } from './demo/demo-data.js';
import { demoDeps } from './demo/demo-deps.js';
import { isDemo } from './demo/demo-mode.js';
import { demoPanel } from './demo/demo-panel.js';
import { applyDesktopMode, applyZoom, readZoom } from './frame/desktop.js';
import { applyRegionsMode } from './frame/regions-mode.js';
import { RegionsLegend } from './frame/regions-legend.js';
import { ShellApp } from './shell-app.js';

const live: ShellDeps = {
  fetch: (input, init) => fetch(input, init),
  events: (url) => new EventSource(url),
  importModule: (url) => import(/* @vite-ignore */ url) as Promise<{ default?: unknown }>,
};

applyDesktopMode();
applyZoom(readZoom());
const regions = applyRegionsMode();
const demo = isDemo();
// The review bar (demo) keeps a strip of the nav panel free.
document.documentElement.classList.toggle('review-bar-on', demo);
const deps = demo ? demoDeps() : live;
const extras = demo ? { ...demoExtras(), panel: demoPanel } : undefined;

const root = document.getElementById('root');
if (root)
  createRoot(root).render(<ShellApp deps={deps} version={shellVersion()} extras={extras} />);
if (regions)
  createRoot(document.body.appendChild(document.createElement('div'))).render(<RegionsLegend />);
