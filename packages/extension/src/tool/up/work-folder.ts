import { type ExtensionPackage } from '../../manifest/manifest.schema.js';
import { type ImagePartKind } from '../../manifest/primitives.schema.js';
import { workerAskOf } from '../../shared/declared.js';
import { WORK_DIR_ENV, WORK_ROOT } from '../../work/work.js';

// The uid and gid of the user node in node:alpine, which runs every part.
const NODE_ID = 1000;

const askedWork = (pkg: ExtensionPackage, part: ImagePartKind) =>
  part === 'worker' ? workerAskOf(pkg.agentage)?.work : undefined;

export const workEnv = (pkg: ExtensionPackage, part: ImagePartKind) =>
  askedWork(pkg, part) ? { [WORK_DIR_ENV]: WORK_ROOT } : {};

// A tmpfs of the asked size: empty at each start, and full at the size, as the estate's folder.
export const workTmpfs = (pkg: ExtensionPackage, part: ImagePartKind) => {
  const work = askedWork(pkg, part);
  if (!work) return {};
  const options = `size=${work.sizeMb}m,uid=${NODE_ID},gid=${NODE_ID},mode=0700`;
  return { tmpfs: [`${WORK_ROOT}:${options}`] };
};
