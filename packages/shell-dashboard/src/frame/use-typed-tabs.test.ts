import { describe, expect, it } from 'vitest';
import type { RightTab } from './frame.types.js';
import { reconcile, typedTab, type Parked } from './use-typed-tabs.js';

const details: RightTab = typedTab({ app: 'logs', type: 'details', key: '', title: 'Details' });
const hist = typedTab({ app: 'memory', type: 'history', key: 'a.md', title: 'History: a' });
const links = typedTab({ app: 'memory', type: 'backlinks', key: '', title: 'Backlinks' });
const LOGS = ['logs:details', { title: 'Details' }] as const;
const both = new Map([
  LOGS,
  ['memory:history', { title: 'History' }],
  ['memory:backlinks', { title: 'Backlinks' }],
]);
const none = new Map([LOGS]);

describe('typed tabs follow the registered types', () => {
  it('parks the tabs of a type that leaves and selects a neighbor', () => {
    const parked = new Map<string, Parked>();
    const s = { tabs: [details, hist, links], active: hist.id, open: true };
    expect(reconcile(s, both, parked)).toBeNull();
    const next = reconcile(s, none, parked);
    expect(next).toEqual({ tabs: [details], active: details.id, open: true });
    expect(parked.get('memory')).toEqual({ tabs: [hist, links], active: hist.id });
  });

  it('restores the parked tabs and the active one when the types come back', () => {
    const parked = new Map<string, Parked>();
    const left = reconcile(
      { tabs: [details, hist, links], active: hist.id, open: true },
      none,
      parked
    )!;
    const back = reconcile(left, both, parked);
    expect(back).toEqual({ tabs: [details, hist, links], active: hist.id, open: true });
    expect(parked.size).toBe(0);
  });

  it('closes the panel when only typed tabs were open and opens it again on return', () => {
    const parked = new Map<string, Parked>();
    const left = reconcile({ tabs: [hist], active: hist.id, open: true }, none, parked)!;
    expect(left).toEqual({ tabs: [], active: '', open: false });
    expect(reconcile(left, both, parked)).toEqual({ tabs: [hist], active: hist.id, open: true });
  });

  it('a tab of a closed panel comes back without opening the panel', () => {
    const parked = new Map<string, Parked>();
    const left = reconcile(
      { tabs: [details, hist], active: details.id, open: false },
      none,
      parked
    )!;
    expect(reconcile(left, both, parked)).toEqual({
      tabs: [details, hist],
      active: details.id,
      open: false,
    });
  });
});
