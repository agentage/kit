import typescriptEslint from '@typescript-eslint/eslint-plugin';
import tsParser from '@typescript-eslint/parser';
import prettierConfig from 'eslint-config-prettier';
// @ts-expect-error eslint-plugin-jsx-a11y ships no types
import jsxA11y from 'eslint-plugin-jsx-a11y';
import playwrightPlugin from 'eslint-plugin-playwright';
import prettierPlugin from 'eslint-plugin-prettier';
import reactHooks from 'eslint-plugin-react-hooks';

// A flat config entry; the plugins type their own rules, so the entries are not narrowed here.
export type EslintEntry = Record<string, unknown>;

export interface EslintOptions {
  // More ignore globs, beside dist, coverage and test-results.
  ignores?: string[];
  // The tsconfig the type-aware rules read.
  project?: string | false;
}

const FETCH = 'Use useAppHost().api: the shell owns auth and the id.';

// The lint of an extension: typescript-eslint, prettier, playwright specs, a11y and hooks for ui and app.
export const eslintConfig = ({
  ignores = [],
  project = './tsconfig.eslint.json',
}: EslintOptions = {}): EslintEntry[] => [
  { ignores: ['dist/**', 'coverage/**', 'test-results/**', ...ignores] },
  {
    files: ['src/**/*.{ts,tsx}', '*.ts'],
    languageOptions: { parser: tsParser, parserOptions: { project } },
    plugins: { '@typescript-eslint': typescriptEslint, prettier: prettierPlugin },
    rules: {
      ...prettierConfig.rules,
      'prettier/prettier': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': [
        'error',
        { prefer: 'type-imports', fixStyle: 'inline-type-imports' },
      ],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/naming-convention': [
        'error',
        { selector: 'interface', format: ['PascalCase'], custom: { regex: '^[A-Z]', match: true } },
        { selector: 'typeAlias', format: ['PascalCase'] },
      ],
      'prefer-const': 'error',
      'prefer-arrow-callback': 'error',
      'arrow-body-style': ['error', 'as-needed'],
      'no-var': 'error',
    },
  },
  {
    files: ['src/**/*.spec.ts'],
    plugins: { playwright: playwrightPlugin },
    rules: {
      'playwright/missing-playwright-await': 'error',
      'playwright/no-force-option': 'error',
    },
  },
  {
    files: ['src/ui/**/*.tsx', 'src/app/**/*.tsx'],
    plugins: { 'jsx-a11y': jsxA11y, 'react-hooks': reactHooks },
    rules: { ...jsxA11y.flatConfigs.recommended.rules, ...reactHooks.configs.recommended.rules },
  },
  {
    files: ['src/app/**/*.tsx'],
    rules: {
      'no-restricted-syntax': ['error', { selector: "Identifier[name='fetch']", message: FETCH }],
    },
  },
];
