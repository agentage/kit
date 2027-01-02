import { describe, expect, it } from 'vitest';
import { knowsCloudRun, knowsPopupChrome, knowsRun, runResultOf } from './desktop-run.js';

describe('knowsRun', () => {
  it.each([
    ['Mozilla/5.0 agentage-desktop/0.2.3', true],
    ['Mozilla/5.0 agentage-desktop/0.2.10', true],
    ['Mozilla/5.0 agentage-desktop/0.3.0', true],
    ['Mozilla/5.0 agentage-desktop/1.0.0', true],
    ['Mozilla/5.0 agentage-desktop/0.2.2', false],
    ['Mozilla/5.0 agentage-desktop/next', false],
    ['Mozilla/5.0 Chrome/140.0.0', false],
  ])('%s: %s', (agent, known) => expect(knowsRun(agent)).toBe(known));
});

describe('knowsCloudRun', () => {
  it.each([
    ['0.3.0', true],
    ['0.3.1', true],
    ['1.0.0', true],
    ['0.2.10', false],
    ['0.2.3', false],
  ])('%s: %s', (version, known) =>
    expect(knowsCloudRun(`Mozilla/5.0 agentage-desktop/${version}`)).toBe(known)
  );
  it('a browser does not know it', () => expect(knowsCloudRun('Chrome/140.0.0')).toBe(false));
});

it.each([
  ['x agentage-desktop/0.3.4 agentage-popup/overlay', true],
  ['agentage-popup/overlay agentage-desktop/0.3.4', true],
  ['x agentage-desktop/0.3.4', false],
  ['x agentage-desktop/0.3.4 agentage-popup/overlay2', false],
  ['x agentage-desktop/0.3.4 my-agentage-popup/overlay', false],
  ['Chrome/140.0.0', false],
])('knowsPopupChrome %s: %s', (agent, known) => expect(knowsPopupChrome(agent)).toBe(known));

it.each([
  ['#sign-in=ended', 'ended'],
  ['#sign-in=failed', 'failed'],
  ['#sign-in=cancelled', 'cancelled'],
  ['#sign-in=other', null],
  ['#sign-in=failed&x=1', null],
  ['', null],
])('the result in the hash %s: %s', (hash, result) => expect(runResultOf(hash)).toBe(result));
