import { createRoot } from 'react-dom/client';
import { createView, platformOf, shellVersion, type ShellDeps } from '@agentage/shell-core';
import { demoExtras } from './demo/demo-data.js';
import { demoDeps } from './demo/demo-deps.js';
import { applyScenario } from './demo/demo-scenario.js';
import { isDemo } from './demo/demo-mode.js';
import { applyPlatform, applyZoom, readZoom } from './frame/desktop.js';
import { ShellApp } from './shell-app.js';

const live: ShellDeps = {
  fetch: (input, init) => fetch(input, init),
  events: (url) => new EventSource(url),
  importModule: (url) => import(/* @vite-ignore */ url) as Promise<{ default?: unknown }>,
};

const view = createView(platformOf());
applyPlatform(view.platform);
applyZoom(readZoom());
const demo = isDemo();
const deps = demo ? demoDeps() : live;
const extras = demo ? demoExtras(applyScenario()) : undefined;

const root = document.getElementById('root');
if (root)
  createRoot(root).render(
    <ShellApp deps={deps} version={shellVersion()} view={view} extras={extras} />
  );
