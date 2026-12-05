import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ESLint } from 'eslint';
import ts from 'typescript';
import { afterAll, describe, expect, it } from 'vitest';
import { eslintConfig } from './eslint.js';
import prettier from './prettier.js';
import { vitestConfig } from './vitest.js';

const lint = async (code: string, filePath: string, ignores?: string[]) => {
  const eslint = new ESLint({
    cwd: process.cwd(),
    overrideConfigFile: true,
    overrideConfig: eslintConfig({ project: false, ...(ignores && { ignores }) }) as never,
  });
  const [result] = await eslint.lintText(code, { filePath });
  return result?.messages.map((m) => m.ruleId ?? m.message) ?? [];
};

describe('the eslint preset', () => {
  it.each(["fetch('/x')", "window.fetch('/x')", "globalThis.fetch('/x')"])(
    'refuses %s in src/app',
    async (call) => {
      const rules = await lint(`export const x = () => ${call};\n`, 'src/app/index.tsx');
      expect(rules).toEqual(['no-restricted-syntax']);
    }
  );

  it('allows fetch outside src/app and clean code in src/api', async () => {
    expect(await lint("export const x = () => fetch('/x');\n", 'src/api/index.ts')).toEqual([]);
  });

  it('refuses any', async () => {
    const rules = await lint('export const x: any = 1;\n', 'src/api/index.ts');
    expect(rules).toEqual(['@typescript-eslint/no-explicit-any']);
  });

  it('adds the ignores of the extension to its own', () => {
    expect(eslintConfig({ ignores: ['gen/**'] })[0]).toEqual({
      ignores: ['dist/**', 'coverage/**', 'test-results/**', 'gen/**'],
    });
  });
});

describe('the vitest preset', () => {
  it('holds the 70 percent floor and takes a test timeout', () => {
    const { test } = vitestConfig({ testTimeout: 15_000 });
    expect(test?.testTimeout).toBe(15_000);
    expect(test?.coverage?.thresholds).toEqual({
      branches: 70,
      functions: 70,
      lines: 70,
      statements: 70,
    });
    expect(vitestConfig().test).not.toHaveProperty('testTimeout');
  });
});

describe('the prettier preset', () => {
  it('is the style of the kit', () => {
    expect(prettier).toMatchObject({ singleQuote: true, printWidth: 100, trailingComma: 'es5' });
  });
});

describe('the tsconfig presets', () => {
  // Inside node_modules, so the package name resolves as it does in an extension.
  const root = join(process.cwd(), 'node_modules/.preset-test');
  mkdirSync(root, { recursive: true });
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const parse = (extending: string) => {
    const dir = mkdtempSync(join(root, 'ext-'));
    mkdirSync(join(dir, 'src'));
    writeFileSync(join(dir, 'src/a.ts'), 'export {};\n');
    const file = join(dir, 'tsconfig.json');
    const source = { extends: extending, compilerOptions: { rootDir: 'src', outDir: 'dist' } };
    writeFileSync(file, JSON.stringify(source));
    return ts.getParsedCommandLineOfConfigFile(file, undefined, {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (d) => {
        throw new Error(String(d.messageText));
      },
    });
  };

  it.each(['base', 'lint', 'build'])('an extension extends %s', (name) => {
    const parsed = parse(`@agentage/extension/config/tsconfig.${name}.json`);
    expect(parsed?.errors).toEqual([]);
    expect(parsed?.options.strict).toBe(true);
    expect(Boolean(parsed?.options.sourceMap)).toBe(name !== 'build');
  });
});
