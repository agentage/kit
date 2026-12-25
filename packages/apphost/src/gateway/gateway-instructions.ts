import { type GatewayCaller } from './caller.js';
import { allOf, seenBy } from './caller-view.js';
import { type GatewayDeps, idsOn, openSource } from './gateway-calls.js';
import { GATEWAY_LIMITS } from './limits.js';

const BETWEEN = '\n\n';

const leftOut = ({ log }: GatewayDeps, extension: string, reason: string) =>
  log.warn('mcp instructions left out', { extension, reason });

// '': the source has none, or gave none now.
const textOf = async (deps: GatewayDeps, caller: GatewayCaller, id: string): Promise<string> => {
  const opened = await openSource(deps, caller, id);
  if (!opened.ok) return '';
  const read = async () => {
    const answer = await deps.client.instructionsOf(opened.target, opened.token);
    if (!answer.ok || answer.value.length <= GATEWAY_LIMITS.instructionsChars) return answer;
    leftOut(deps, id, 'too_long');
    // Kept as none: a text of any length must not stay in memory for each caller.
    return { ok: true as const, value: '' };
  };
  const answer = await deps.texts(caller.key, id, read);
  if (!answer.ok) leftOut(deps, id, answer.kind);
  return answer.ok ? answer.value.trim() : '';
};

// The instructions of every source that is on for the caller, each one whole or not at all.
export const instructionsFor = async (
  deps: GatewayDeps,
  caller: GatewayCaller
): Promise<string | undefined> => {
  const { good = allOf(deps) } = await seenBy(deps, caller);
  const ids = idsOn(good);
  const texts = await Promise.all(ids.map((id) => textOf(deps, caller, id)));
  let joined = '';
  for (const [i, id] of ids.entries()) {
    if (!texts[i]) continue;
    const next = `${joined && joined + BETWEEN}# ${id}${BETWEEN}${texts[i]}`;
    if (next.length <= GATEWAY_LIMITS.instructionsChars) joined = next;
    else leftOut(deps, id, 'too_long');
  }
  return joined || undefined;
};
