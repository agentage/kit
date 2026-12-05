import type { ViteUserConfig } from 'vitest/config';

export interface VitestOptions {
  // For tests that boot a database or a server.
  testTimeout?: number;
  // Source globs counted by coverage (default: ts files and the tsx of the app part).
  coverageInclude?: string[];
  coverageExclude?: string[];
}

// The test config of an extension: the 70 percent coverage floor is the kit's rule.
export const vitestConfig = ({
  testTimeout,
  coverageInclude = ['src/**/*.ts', 'src/app/**/*.tsx'],
  coverageExclude = ['**/*.spec.ts', '**/*.test.{ts,tsx}'],
}: VitestOptions = {}): ViteUserConfig => ({
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    ...(testTimeout !== undefined && { testTimeout }),
    coverage: {
      provider: 'v8',
      include: coverageInclude,
      exclude: coverageExclude,
      thresholds: { branches: 70, functions: 70, lines: 70, statements: 70 },
    },
  },
});
