// localStorage that never throws: blocked storage keeps nothing and reads null (one helper in shell-core).
export { readStore, writeStore } from '@agentage/shell-core';

export const rootVarPx = (name: string, fallback: number, min: number, max: number): number => {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name);
  const vw = raw.trim().endsWith('vw') ? window.innerWidth / 100 : 1;
  const n = Math.round(parseFloat(raw) * vw) || fallback;
  return Math.min(max, Math.max(min, n));
};
