import { readFileSync } from 'node:fs';

export const ROUTER_KEY_HEADER = 'x-agentage-router-key';
const SHAPE = /^[0-9a-f]{64}$/;

// The key of AGENTAGE_ROUTER_KEY_FILE; a refusal names the file and the fault, never the content.
export const routerKeyOf = (file: string | undefined): string | undefined => {
  if (file === undefined) return undefined;
  const name = 'AGENTAGE_ROUTER_KEY_FILE';
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (err) {
    throw new Error(
      `${name} ${file}: cannot read it (${(err as { code?: string }).code ?? 'error'})`
    );
  }
  const key = text.replace(/\r?\n$/, '');
  if (!SHAPE.test(key)) throw new Error(`${name} ${file}: not 64 lower-case hex characters`);
  return key;
};
