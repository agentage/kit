import { type HelmetOptions } from 'helmet';
import { type ExtensionPackage } from '../manifest/manifest.schema.js';

// The reviewed sources of each preset, as the provider documents them without its ads features.
const TAG = 'https://www.googletagmanager.com';
const HITS = [TAG, 'https://*.google-analytics.com'];
const PRESETS = {
  ga4: { script: [TAG], connect: [...HITS, 'https://*.google.com'], img: HITS },
} as const;

export type AnalyticsSources = { readonly [K in 'script' | 'connect' | 'img']: readonly string[] };

export const analyticsOf = (pkg: ExtensionPackage): AnalyticsSources | undefined =>
  pkg.agentage.analytics && PRESETS[pkg.agentage.analytics];

// The policy of a part that has none of its own: helmet's default, plus the preset the manifest names.
export const analyticsHelmet = (pkg: ExtensionPackage): HelmetOptions | undefined => {
  const sources = analyticsOf(pkg);
  if (!sources) return undefined;
  const directives = {
    scriptSrc: ["'self'", ...sources.script],
    connectSrc: ["'self'", ...sources.connect],
    imgSrc: ["'self'", 'data:', ...sources.img],
  };
  return { contentSecurityPolicy: { directives } };
};
