import { type Env } from '../runtime/build-info.js';

const CORE = '{core}';

// Only the exact value `{core}` or a value that starts with `{core}/` is a placeholder.
export const isCorePlaceholder = (value: unknown): value is string =>
  typeof value === 'string' && (value === CORE || value.startsWith(`${CORE}/`));

// The core address of env in place of the placeholder; a missing address names the setting.
export const resolveCore = (key: string, value: unknown, env: Env): unknown => {
  if (!isCorePlaceholder(value)) return value;
  const core = env['AGENTAGE_CORE_URL']?.replace(/\/+$/, '');
  if (!core) throw new Error(`setting ${key}: ${CORE} needs AGENTAGE_CORE_URL, which is not set`);
  return core + value.slice(CORE.length);
};
