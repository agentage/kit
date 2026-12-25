import { mkdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { missingSdk } from '../test-support/copilot-run.js';
import { tempConfigDir } from '../test-support/daemon-harness.js';
import { hostSdk } from './copilot-sdk.js';

const install = async (configDir: string, code: string) => {
  const dir = join(configDir, 'agents/sdk/node_modules/@microsoft/copilot-sdk');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'index.js'), code);
};

it('takes the SDK beside the app host, then the one in agents/sdk, also when it comes later', async () => {
  const configDir = await tempConfigDir();
  const load = hostSdk(configDir, missingSdk);
  await expect(load()).rejects.toThrow(
    `npm install @microsoft/copilot-sdk@2.0.16 --prefix "${join(configDir, 'agents/sdk')}"`
  );
  await install(configDir, "exports.CopilotClient = 'own';");
  expect(await load()).toEqual({ CopilotClient: 'own' });
  const beside = { CopilotClient: 'beside' } as never;
  expect(await hostSdk(configDir, async () => beside)()).toBe(beside);
});

it('an SDK that is there but does not load is not reported as absent', async () => {
  const configDir = await tempConfigDir();
  await install(configDir, "require('koffi-none');");
  await expect(hostSdk(configDir, missingSdk)()).rejects.toThrow("'koffi-none'");
});

it('an SDK whose folder was removed after a load is absent until it is installed again', async () => {
  const configDir = await tempConfigDir();
  const load = hostSdk(configDir, missingSdk);
  await install(configDir, "exports.CopilotClient = 'own';");
  await load();
  await rm(join(configDir, 'agents/sdk'), { recursive: true });
  await expect(load()).rejects.toThrow('npm install @microsoft/copilot-sdk@2.0.16 --prefix');
  await install(configDir, "exports.CopilotClient = 'own';");
  expect(await load()).toEqual({ CopilotClient: 'own' });
});
