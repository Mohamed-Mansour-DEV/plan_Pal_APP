import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    include: [
      'tests/foundation/**/*.test.ts',
      'tests/integration/classification/**/*.test.ts',
      'tests/evaluation/classification/**/*.ts',
      'tests/integration/classification/**/*.test.ts',
    ],
    passWithNoTests: false,
    testTimeout: 15000,
    fileParallelism: false,
  },
});
