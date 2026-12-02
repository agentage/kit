import { fail, type Setting } from '@agentage/extension/internal';
import { type Installed } from './installed.js';

export interface Declarer {
  id: string;
  setting: Setting;
}

// What two declarations of one shared.<key> must agree on; a default may differ.
const shapeOf = (s: Setting) => JSON.stringify([s.type, s.enum ?? null]);

const sayShape = (s: Setting) => (s.enum ? `${s.type} of ${s.enum.join('|')}` : s.type);

export const SHARED_CONFLICT = 'SHARED_CONFLICT';

const isShared = (key: string) => key.startsWith('shared.');

// Each installed extension that declares the setting shared.<key>, in installation.json order.
export const settingDeclarers = (
  installed: ReadonlyMap<string, Installed>,
  key: string
): Declarer[] =>
  [...installed].flatMap(([id, one]) => {
    const setting = one.agentage.settings?.[key];
    return setting && Object.hasOwn(one.agentage.settings ?? {}, key) ? [{ id, setting }] : [];
  });

export const secretDeclarers = (installed: ReadonlyMap<string, Installed>, key: string): string[] =>
  [...installed].flatMap(([id, one]) =>
    (one.agentage.secrets ?? []).some((s) => (typeof s === 'string' ? s : s.name) === key)
      ? [id]
      : []
  );

// The words of a conflict between two declarers, or undefined when they agree.
export const conflictOf = (key: string, a: Declarer, b: Declarer): string | undefined =>
  shapeOf(a.setting) === shapeOf(b.setting)
    ? undefined
    : `setting ${key}: ${a.id} declares ${sayShape(a.setting)}, ${b.id} declares ${sayShape(b.setting)}`;

// The first conflict among all declarers of key: the value API refuses a write to it.
export const firstConflict = (key: string, declarers: Declarer[]): string | undefined => {
  const [first, ...rest] = declarers;
  return first && rest.map((other) => conflictOf(key, first, other)).find(Boolean);
};

export const conflictRefusal = (why: string) =>
  fail('VALIDATION_ERROR', `${why}: one of them must change its declaration`, {
    code: SHARED_CONFLICT,
  });

// The later extension of a conflict does not start: the earlier rows of installation.json win.
export const launchConflict = (
  id: string,
  installed: ReadonlyMap<string, Installed>,
  order: readonly string[]
): string | undefined => {
  const earlier = new Set(order.slice(0, Math.max(order.indexOf(id), 0)));
  const mine = Object.keys(installed.get(id)?.agentage.settings ?? {}).filter(isShared);
  for (const key of mine) {
    const all = settingDeclarers(installed, key);
    const own = all.find((d) => d.id === id);
    const why = all.filter((d) => earlier.has(d.id)).map((d) => own && conflictOf(key, d, own));
    if (why.find(Boolean)) return why.find(Boolean);
  }
  return undefined;
};
