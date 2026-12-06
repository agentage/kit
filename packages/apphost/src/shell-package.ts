import { createRequire } from 'node:module';
import { dirname } from 'node:path';

// The default shell: served by the local daemon and by any cloud host that names it (J.4.5 row 1).
export const SHELL_PACKAGE = '@agentage/shell-dashboard';

// The shells a cloud host may name in installation.json; the daemon serves the first.
export const CARRIED_SHELLS = [SHELL_PACKAGE, '@agentage/shell-docs'];

// Its folder (package.json and dist/), as the program resolves it; undefined when not installed.
export const shellPackageDir = (
  from: string = import.meta.url,
  name: string = SHELL_PACKAGE
): string | undefined => {
  try {
    return dirname(createRequire(from).resolve(`${name}/package.json`));
  } catch {
    return undefined;
  }
};

// The folder of the shell a cloud host names; a name the program does not carry gets the default,
// so the start refuses it with the name it carries.
export const carriedShellDir = (name: string): string | undefined =>
  shellPackageDir(import.meta.url, CARRIED_SHELLS.includes(name) ? name : SHELL_PACKAGE);
